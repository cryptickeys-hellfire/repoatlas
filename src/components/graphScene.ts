import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { UNRELATED, type GraphNode, type Neighbourhood } from '../graph'

// Kept in step with the custom properties at the top of styles.css.
const COLORS = { selected: 0xb8005c, in: 0x99490a, out: 0x00639c, idle: 0x9fb0b8, idleDense: 0xd3dde1, plate: 0x14232b, unrelated: 0x6f838d }
const FOV = 32
const CURVE_STEPS = 18
const TWEEN_MS = 700
// Opening a map: it unfolds from the selected file while the camera swings round.
const OPEN_MS = 1500
const REOPEN_MS = 850
const OPEN_SWING = 0.7
const DRIFT = { angle: 0.17, period: 15000 }
// The full opening plays once per visit; after that it would only be in the way.
let openedBefore = false
const PLATE_OPACITY = { fill: 0.03, line: 0.28 }
const HOME = { azimuth: -0.4, polar: 1.27 }

type Placed = GraphNode & { mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>; from: THREE.Vector3; to: THREE.Vector3; radius: number; fromScale: number }
export type GraphScene = ReturnType<typeof createGraphScene>

const hopColor = (hop: number) => hop === UNRELATED ? COLORS.unrelated : hop === 0 ? COLORS.selected : hop < 0 ? COLORS.in : COLORS.out

/**
 * Lays files out in layers by import distance: importers on one side, imports on the other.
 * Labels are DOM elements supplied by React, so text stays sharp and keyboard reachable.
 * Frames are only drawn while something is changing and the canvas can be seen.
 */
export function createGraphScene(host: HTMLElement, labels: Map<string, HTMLElement>, options: { reduceMotion: boolean; onSelect: (path: string) => void; onHover: (path: string | null) => void; onLost: () => void }) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  const canvas = renderer.domElement
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setClearColor(0x000000, 0)
  canvas.className = 'three-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  host.prepend(canvas)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 200)

  const controls = new OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.enableZoom = false
  controls.enableDamping = !options.reduceMotion
  controls.dampingFactor = 0.12
  // Beyond these angles the layers line up behind each other and stop being readable.
  controls.minAzimuthAngle = -1.15
  controls.maxAzimuthAngle = 1.15
  controls.minPolarAngle = 0.7
  controls.maxPolarAngle = 1.9
  // OrbitControls blocks touch scrolling by default, which would trap the page on phones.
  canvas.style.touchAction = 'pan-y'

  const sphere = new THREE.SphereGeometry(1, 28, 20)
  const cone = new THREE.ConeGeometry(0.085, 0.24, 14)
  const coneMaterial = new THREE.MeshBasicMaterial()
  const lineMaterial = new LineMaterial({ linewidth: 2, vertexColors: true, transparent: true, opacity: 0.95 })
  const plateFill = new THREE.MeshBasicMaterial({ color: COLORS.plate, transparent: true, opacity: PLATE_OPACITY.fill, side: THREE.DoubleSide, depthWrite: false })
  const plateLine = new THREE.LineBasicMaterial({ color: COLORS.plate, transparent: true, opacity: PLATE_OPACITY.line })
  const plates = new THREE.Group()
  scene.add(plates)

  let graph: Neighbourhood = { nodes: [], edges: [], hiddenCount: 0 }
  let nodes = new Map<string, Placed>()
  let lines: LineSegments2 | null = null
  let cones: THREE.InstancedMesh | null = null
  let headings: { key: string; point: THREE.Vector3 }[] = []
  let sizes = new Map<string, [number, number]>()
  let extent = { x: 1, y: 1 }
  let hovered: string | null = null
  let zoom = 1
  let portrait = false
  let size = { width: 0, height: 0 }
  let tweenStart = 0
  let tweening = false
  let opening = false
  let swing = 0
  let shownScope: string | undefined
  let freshEdges = new Set<number>()
  let drift = false
  let held = false
  let driftSpeed = 0
  let spin = 0
  let driftPhase = 0
  let lastFrame = 0
  const lastSpot = new Map<string, number>()
  let distance = { from: 14, to: 14 }
  let frame = 0
  let onScreen = true
  let disposed = false

  const invalidate = () => { if (!frame && !disposed && onScreen && !document.hidden && size.width) frame = requestAnimationFrame(draw) }

  function layout() {
    // Folder maps are small enough for the roomier layout that nearby files use.
    const whole = graph.nodes[0].layer !== undefined && !graph.nodes[0].folder
    const layers = new Map<number, GraphNode[]>()
    for (const node of [...graph.nodes].sort((a, b) => whole ? a.path.localeCompare(b.path) : 0)) { const layer = node.layer ?? node.hop; const list = layers.get(layer); if (list) list.push(node); else layers.set(layer, [node]) }
    const hops = [...layers.keys()].sort((a, b) => a - b)
    const spots = new Map<string, THREE.Vector3>()
    plates.children.forEach((child) => (child as THREE.Mesh).geometry.dispose())
    plates.clear()
    headings = []
    const addPlate = (width: number, height: number, position: THREE.Vector3, axis: 'x' | 'y') => {
      const plane = new THREE.PlaneGeometry(width, height)
      if (axis === 'y') plane.rotateY(Math.PI / 2); else plane.rotateX(Math.PI / 2)
      const fill = new THREE.Mesh(plane, plateFill)
      const outline = new THREE.LineSegments(new THREE.EdgesGeometry(plane), plateLine)
      fill.position.copy(position); outline.position.copy(position)
      plates.add(fill, outline)
    }

    if (whole) {
      // Each layer is a grid on its own plate, so a large project grows in depth instead of off screen.
      const largest = Math.max(...hops.map((hop) => layers.get(hop)!.length))
      const across = Math.max(portrait ? 4 : 5, Math.ceil(Math.sqrt(largest) * (portrait ? 1 : 1.25)))
      const step = portrait ? 6 / across : 1.05
      const gap = portrait ? Math.max(1.7, 9 / hops.length) : 3.4
      const deepest = Math.ceil(largest / across)
      const half = ((hops.length - 1) / 2) * gap
      hops.forEach((hop, order) => {
        const items = layers.get(hop)!
        const main = (order - (hops.length - 1) / 2) * gap
        items.forEach((node, index) => {
          const slot = index % across, row = Math.floor(index / across)
          const a = ((Math.min(across, items.length - row * across) - 1) / 2 - slot) * step
          const depth = ((Math.ceil(items.length / across) - 1) / 2 - row) * 1.15
          spots.set(node.path, portrait ? new THREE.Vector3(-a, -main, depth) : new THREE.Vector3(main, a, depth))
        })
        if (portrait) addPlate(across * step + 0.8, deepest * 1.15 + 0.9, new THREE.Vector3(0, -main, 0), 'x')
        else { addPlate(deepest * 1.15 + 0.9, across * step + 0.8, new THREE.Vector3(main, 0, 0), 'y'); headings.push({ key: `hop:${hop}`, point: new THREE.Vector3(main, (across * step + 0.8) / 2, 0) }) }
      })
      const spread = (deepest * 1.15) / 2
      extent = portrait ? { x: (across * step) / 2, y: half + spread * 0.35 } : { x: half + spread * 0.5, y: (across * step) / 2 + spread * 0.3 }
    } else if (portrait) {
      // Narrow screens: layers stack top to bottom, three files to a row.
      const rows = hops.flatMap((hop) => { const items = layers.get(hop)!; return Array.from({ length: Math.ceil(items.length / 3) }, (_, row) => ({ hop, first: row === 0, items: items.slice(row * 3, row * 3 + 3) })) })
      const gap = 1.9
      rows.forEach((row, index) => {
        const y = ((rows.length - 1) / 2 - index) * gap
        row.items.forEach((node, column) => spots.set(node.path, new THREE.Vector3((column - (row.items.length - 1) / 2) * 2.5, y, row.items.length > 1 ? (column % 2 ? 0.5 : -0.5) : 0)))
        addPlate(7.4, 2.4, new THREE.Vector3(0, y, 0), 'x')
      })
      extent = { x: 2.5, y: ((rows.length - 1) / 2) * gap }
    } else {
      const tallest = Math.max(...hops.map((hop) => layers.get(hop)!.length))
      const spacing = graph.nodes[0].folder ? 1.9 : 1.15
      const height = Math.max(3.6, tallest * spacing + 0.9)
      const middle = (hops[0] + hops[hops.length - 1]) / 2
      for (const hop of hops) {
        const items = layers.get(hop)!
        const x = (hop - middle) * 3.5
        const gap = Math.min(Math.max(1.7, spacing), (height - 0.9) / items.length)
        items.forEach((node, index) => spots.set(node.path, new THREE.Vector3(x, ((items.length - 1) / 2 - index) * gap, items.length > 1 ? (index % 2 ? 0.45 : -0.45) : 0)))
        addPlate(3, height, new THREE.Vector3(x, 0, 0), 'y')
        headings.push({ key: `hop:${hop}`, point: new THREE.Vector3(x, height / 2, 0) })
      }
      extent = { x: ((hops.length - 1) / 2) * 3.5, y: height / 2 }
    }
    return spots
  }

  function fitDistance() {
    // Reserve pixels for label text, then choose the distance that fits the layers in what is left.
    const usableX = Math.max(60, size.width / 2 - (portrait ? 62 : 84))
    const usableY = Math.max(60, size.height / 2 - 60)
    const scale = Math.min(usableX / Math.max(extent.x, 0.1), usableY / Math.max(extent.y, 0.1), portrait ? 62 : 74)
    return size.height / 2 / (Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * scale) / zoom + 0.8
  }

  const easeOut = (value: number, power = 4) => 1 - Math.pow(1 - THREE.MathUtils.clamp(value, 0, 1), power)
  function turn(angle: number) {
    const spherical = new THREE.Spherical().setFromVector3(camera.position)
    spherical.theta = THREE.MathUtils.clamp(spherical.theta + angle, controls.minAzimuthAngle, controls.maxAzimuthAngle)
    camera.position.setFromSpherical(spherical)
  }
  function setDistance(value: number) { camera.position.setLength(value) }

  function buildEdges() {
    if (lines) { scene.remove(lines); lines.geometry.dispose(); lines = null }
    if (cones) { scene.remove(cones); cones.dispose(); cones = null }
    if (!graph.edges.length) return
    const geometry = new LineSegmentsGeometry()
    geometry.setPositions(new Float32Array(graph.edges.length * CURVE_STEPS * 6))
    geometry.setColors(new Float32Array(graph.edges.length * CURVE_STEPS * 6))
    lines = new LineSegments2(geometry, lineMaterial)
    lines.frustumCulled = false
    cones = new THREE.InstancedMesh(cone, coneMaterial, graph.edges.length)
    cones.frustumCulled = false
    scene.add(lines, cones)
    paintEdges()
  }

  function paintEdges() {
    if (!lines || !cones) return
    const colors = (lines.geometry.attributes.instanceColorStart as THREE.InterleavedBufferAttribute).data
    const focus = hovered ?? graph.nodes[0].path
    const color = new THREE.Color()
    const idle = graph.edges.length > 60 ? COLORS.idleDense : COLORS.idle
    graph.edges.forEach((edge, index) => {
      color.set(edge.to === focus ? COLORS.in : edge.from === focus ? COLORS.out : idle)
      for (let offset = 0; offset < CURVE_STEPS * 2; offset++) color.toArray(colors.array, (index * CURVE_STEPS * 2 + offset) * 3)
      cones!.setColorAt(index, color)
    })
    colors.needsUpdate = true
    if (cones.instanceColor) cones.instanceColor.needsUpdate = true
  }

  const curve = new THREE.CubicBezierCurve3()
  const point = new THREE.Vector3(), tangent = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
  const matrix = new THREE.Matrix4(), rotation = new THREE.Quaternion(), unit = new THREE.Vector3(1, 1, 1)
  /** `grown` is how much of each new edge has been drawn, from 0 to 1. */
  function moveEdges(grown = 1) {
    if (!lines || !cones) return
    const positions = (lines.geometry.attributes.instanceStart as THREE.InterleavedBufferAttribute).data
    graph.edges.forEach((edge, index) => {
      const start = nodes.get(edge.from)!, end = nodes.get(edge.to)!
      const reach = start.mesh.position.distanceTo(end.mesh.position) * 0.4
      curve.v0.copy(start.mesh.position); curve.v3.copy(end.mesh.position)
      curve.v1.copy(curve.v0); curve.v2.copy(curve.v3)
      if (portrait) { curve.v1.y -= reach; curve.v2.y += reach } else { curve.v1.x += reach; curve.v2.x -= reach }
      const reached = freshEdges.has(index) ? Math.max(grown, 0.001) : 1
      for (let step = 0; step < CURVE_STEPS; step++) {
        curve.getPoint(step / CURVE_STEPS * reached, point).toArray(positions.array, (index * CURVE_STEPS + step) * 6)
        curve.getPoint((step + 1) / CURVE_STEPS * reached, point).toArray(positions.array, (index * CURVE_STEPS + step) * 6 + 3)
      }
      curve.getTangent(reached, tangent)
      rotation.setFromUnitVectors(up, tangent)
      curve.getPoint(reached, point).addScaledVector(tangent, -(end.radius + 0.13) * reached)
      cones!.setMatrixAt(index, matrix.compose(point, rotation, unit.setScalar(Math.min(1, reached * 4))))
    })
    positions.needsUpdate = true
    cones.instanceMatrix.needsUpdate = true
  }

  const projected = new THREE.Vector3()
  /** Whole pixels keep still text sharp; fractions keep moving text smooth. */
  function placeLabels(settled: boolean) {
    type Box = { left: number; top: number; right: number; bottom: number }
    const pixelsPerUnit = size.height / 2 / (Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * camera.position.length())
    const toScreen = (position: THREE.Vector3) => { projected.copy(position).project(camera); return { x: (projected.x * 0.5 + 0.5) * size.width, y: (-projected.y * 0.5 + 0.5) * size.height } }
    const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const dots = [...nodes.values()].map((node) => { const { x, y } = toScreen(node.mesh.position); const r = node.radius * pixelsPerUnit; return { node, x, y, r, box: { left: x - r, top: y - r, right: x + r, bottom: y + r } } })
    const tools = host.parentElement?.querySelector<HTMLElement>('.three-tools')
    const taken: Box[] = tools ? [{ left: tools.offsetLeft, top: tools.offsetTop, right: tools.offsetLeft + tools.offsetWidth, bottom: tools.offsetTop + tools.offsetHeight }] : []
    const place = (key: string, spots: [number, number][], own?: GraphNode) => {
      const element = labels.get(key)
      if (!element) return
      const [width, height] = sizes.get(key) ?? [0, 0]
      const boxes = spots.map(([left, top]) => ({ left, top, right: left + width, bottom: top + height }))
      const linked = own && own.hop !== UNRELATED
      // Names of linked files may cover unrelated dots, and the selected file is always named.
      // Try the spot used last time first, so names don't hop about while the map turns.
      const last = tweening ? 0 : lastSpot.get(key) ?? 0
      const box = [boxes[last], ...boxes].find((candidate) => candidate && candidate.left >= 2 && candidate.right <= size.width - 2 && !taken.some((other) => overlaps(candidate, other)) && !dots.some((dot) => dot.node.path !== own?.path && !(linked && dot.node.hop === UNRELATED) && overlaps(candidate, dot.box))) ?? (own?.hop === 0 ? boxes[0] : undefined)
      // With no free spot the label is dropped. Its node stays, and hovering it moves the label to the front.
      element.style.visibility = box ? 'visible' : 'hidden'
      if (box) { element.style.transform = `translate(${settled ? Math.round(box.left) : box.left.toFixed(2)}px, ${settled ? Math.round(box.top) : box.top.toFixed(2)}px)`; taken.push(box); lastSpot.set(key, boxes.indexOf(box)) }
    }
    dots.sort((a, b) => Number(b.node.path === hovered) - Number(a.node.path === hovered) || Math.abs(a.node.hop) - Math.abs(b.node.hop) || b.node.mesh.position.z - a.node.mesh.position.z)
    // Unrelated files are only named while there is room and time; hovering names any of them.
    let budget = 40
    for (const { node, x, y, r } of dots) {
      if (node.hop === UNRELATED && node.path !== hovered && budget-- <= 0) { const element = labels.get(node.path); if (element) element.style.visibility = 'hidden'; continue }
      const [width, height] = sizes.get(node.path) ?? [0, 0]
      const below: [number, number] = [x - width / 2, y + r + 4], above: [number, number] = [x - width / 2, y - r - 4 - height]
      const left: [number, number] = [x - r - 6 - width, y - height / 2], right: [number, number] = [x + r + 6, y - height / 2]
      place(node.path, node.hop < 0 ? [below, left, above, right] : [below, right, above, left], node)
    }
    // The portrait layout has no headings, so clear any left from before the screen was rotated.
    if (!headings.length) labels.forEach((element, key) => { if (key.startsWith('hop:')) element.style.visibility = 'hidden' })
    for (const { key, point: position } of headings) { const { x, y } = toScreen(position); const [width, height] = sizes.get(key) ?? [0, 0]; place(key, [[x - width / 2, y - height - 4], [x - width / 2, y + 12]]) }
  }

  function draw(now: number) {
    frame = 0
    if (tweening) {
      const progress = Math.min(1, (now - tweenStart) / (opening ? (openedBefore ? REOPEN_MS : OPEN_MS) : TWEEN_MS))
      const eased = easeOut(progress)
      nodes.forEach((node) => {
        // Files further from the selected one leave a little later.
        const wait = opening ? Math.min(Math.abs(node.hop), 3) * 0.08 : 0
        const own = easeOut((progress - wait) / (1 - wait))
        node.mesh.position.lerpVectors(node.from, node.to, own)
        node.mesh.scale.setScalar(THREE.MathUtils.lerp(node.fromScale, node.radius, own))
      })
      setDistance(THREE.MathUtils.lerp(distance.from, distance.to, eased))
      if (opening) {
        const left = OPEN_SWING * (1 - eased)
        turn(swing - left); swing = left
        plateFill.opacity = PLATE_OPACITY.fill * eased; plateLine.opacity = PLATE_OPACITY.line * eased
        if (progress > 0.4) host.removeAttribute('data-opening')
      }
      moveEdges(easeOut(opening ? (progress - 0.15) / 0.85 : progress, 3))
      tweening = progress < 1
      if (!tweening) finishOpening()
    }
    const elapsed = Math.min(50, now - lastFrame)
    lastFrame = now
    // Ease in and out of the drift rather than stopping dead under the pointer.
    driftSpeed += ((drift && !held && !tweening ? 1 : 0) - driftSpeed) * Math.min(1, elapsed / 260)
    if (driftSpeed < 0.004 && (held || !drift)) driftSpeed = 0
    if (driftSpeed) {
      const before = Math.sin(driftPhase)
      driftPhase += (elapsed / DRIFT.period) * Math.PI * 2 * driftSpeed
      turn(DRIFT.angle * (Math.sin(driftPhase) - before))
    }
    if (spin) { const part = Math.abs(spin) < 0.002 ? spin : spin * Math.min(1, elapsed / 110); turn(part); spin -= part }
    const drifting = driftSpeed > 0 || (drift && !held) || spin !== 0
    const moving = controls.update()
    renderer.render(scene, camera)
    placeLabels(!tweening && !moving && !drifting)
    if (tweening || moving || drifting) invalidate()
  }

  function finishOpening() {
    if (opening) openedBefore = true
    opening = false; swing = 0
    plateFill.opacity = PLATE_OPACITY.fill; plateLine.opacity = PLATE_OPACITY.line
    host.removeAttribute('data-opening')
  }

  function startTween(animate: boolean) {
    distance = { from: camera.position.length(), to: fitDistance() }
    if (animate && !options.reduceMotion) { tweenStart = performance.now(); tweening = true }
    else { tweening = false; finishOpening(); nodes.forEach((node) => { node.mesh.position.copy(node.to); node.mesh.scale.setScalar(node.radius) }); setDistance(distance.to); moveEdges() }
    invalidate()
  }

  function measure() { sizes = new Map([...labels].map(([key, element]) => [key, [element.offsetWidth, element.offsetHeight]])) }

  function setGraph(next: Neighbourhood, scope: string) {
    const edgeKey = (edge: { from: string; to: string }) => `${edge.from}\n${edge.to}`
    const known = new Set(shownScope === scope ? graph.edges.map(edgeKey) : [])
    freshEdges = new Set(next.edges.flatMap((edge, index) => known.has(edgeKey(edge)) ? [] : [index]))
    const previous = nodes
    graph = next
    hovered = null
    const spots = layout()
    const origin = previous.get(next.nodes[0].path)?.mesh.position ?? new THREE.Vector3()
    nodes = new Map()
    for (const node of next.nodes) {
      const old = previous.get(node.path)
      const mesh = old?.mesh ?? new THREE.Mesh(sphere, new THREE.MeshBasicMaterial())
      const radius = node.folder ? Math.min(portrait ? 0.26 : 0.34, 0.12 + Math.sqrt(node.folder.files.length) * 0.02) : node.hop === 0 ? 0.25 : Math.abs(node.hop) === 1 ? 0.16 : node.hop === UNRELATED ? 0.09 : 0.11
      if (!old) { mesh.position.copy(origin); mesh.scale.setScalar(0.001); scene.add(mesh) }
      mesh.material.color.set(hopColor(node.hop))
      mesh.userData.path = node.path
      nodes.set(node.path, { ...node, mesh, radius, fromScale: mesh.scale.x, from: mesh.position.clone(), to: spots.get(node.path)! })
      previous.delete(node.path)
    }
    previous.forEach((node) => { scene.remove(node.mesh); node.mesh.material.dispose() })
    measure()
    buildEdges()
    lastSpot.clear()
    if (shownScope !== scope && !options.reduceMotion) {
      if (!opening) { opening = true; swing = 0; turn(-OPEN_SWING); swing = OPEN_SWING }
      host.setAttribute('data-opening', '')
    }
    shownScope = scope
    startTween(true)
  }

  function setHover(path: string | null) {
    if (path === hovered) return
    hovered = path
    labels.forEach((element, key) => element.toggleAttribute('data-hover', key === path))
    paintEdges()
    invalidate()
  }

  function goHome() { camera.position.setFromSphericalCoords(camera.position.length() || 14, HOME.polar, HOME.azimuth); controls.update() }

  function resize() {
    const width = host.clientWidth, height = host.clientHeight
    if (!width || !height || (width === size.width && height === size.height)) return
    size = { width, height }
    renderer.setSize(width, height, false)
    lineMaterial.resolution.set(width, height)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    const wasPortrait = portrait
    portrait = width < 560
    if (nodes.size) { if (wasPortrait !== portrait) { const spots = layout(); nodes.forEach((node) => node.to.copy(spots.get(node.path)!)) } measure(); startTween(false) }
  }

  // The map waits while it is being used, so nothing moves away from the pointer.
  const stage = host.parentElement!
  const hold = () => { held = true }
  const release = () => { held = stage.matches(':hover') || Boolean(stage.querySelector(':focus-visible')); invalidate() }
  stage.addEventListener('pointerenter', hold)
  stage.addEventListener('pointerleave', release)
  stage.addEventListener('focusin', hold)
  stage.addEventListener('focusout', release)

  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  let down: [number, number] = [0, 0]
  const pick = (event: MouseEvent) => {
    const rect = canvas.getBoundingClientRect()
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointer, camera)
    return raycaster.intersectObjects([...nodes.values()].map((node) => node.mesh), false)[0]?.object.userData.path as string | undefined
  }
  const onDown = (event: PointerEvent) => { down = [event.clientX, event.clientY] }
  const onMove = (event: PointerEvent) => { if (event.buttons) return; const path = pick(event) ?? null; canvas.style.cursor = path ? 'pointer' : ''; options.onHover(path) }
  const onLeave = () => options.onHover(null)
  const onClick = (event: MouseEvent) => { if (Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 5) return; const path = pick(event); if (path) options.onSelect(path) }
  const onLost = (event: Event) => { event.preventDefault(); options.onLost() }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerleave', onLeave)
  canvas.addEventListener('click', onClick)
  canvas.addEventListener('webglcontextlost', onLost)
  controls.addEventListener('change', invalidate)
  document.addEventListener('visibilitychange', invalidate)
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(host)
  const intersection = new IntersectionObserver((entries) => { onScreen = entries[entries.length - 1].isIntersecting; invalidate() })
  intersection.observe(host)
  void document.fonts?.ready.then(() => { if (!disposed) { measure(); invalidate() } })

  resize()
  goHome()

  return {
    setGraph, setHover,
    setDrift(next: boolean) { drift = next; invalidate() },
    zoomBy(factor: number) { zoom = THREE.MathUtils.clamp(zoom * factor, 0.6, 2.4); startTween(true) },
    rotateBy(angle: number) {
      if (options.reduceMotion) { turn(angle); controls.update(); invalidate(); return }
      spin += angle
      invalidate()
    },
    reset() { zoom = 1; goHome(); startTween(true) },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      stage.removeEventListener('pointerenter', hold); stage.removeEventListener('pointerleave', release)
      stage.removeEventListener('focusin', hold); stage.removeEventListener('focusout', release)
      resizeObserver.disconnect(); intersection.disconnect()
      document.removeEventListener('visibilitychange', invalidate)
      canvas.removeEventListener('webglcontextlost', onLost)
      controls.dispose()
      nodes.forEach((node) => node.mesh.material.dispose())
      plates.children.forEach((child) => (child as THREE.Mesh).geometry.dispose())
      lines?.geometry.dispose(); cones?.dispose()
      for (const item of [sphere, cone, coneMaterial, lineMaterial, plateFill, plateLine]) item.dispose()
      renderer.dispose()
      // Browsers cap live WebGL contexts, so release this one when switching between 2D and 3D.
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
