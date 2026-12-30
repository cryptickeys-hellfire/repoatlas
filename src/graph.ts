import type { RepoModel } from './analyzer'

/** `hop` for files with no direct link to the selected one, used by the whole-project map. */
export const UNRELATED = 99
/** Negative hops import the selected file; positive hops are imported by it. `layer` overrides where the node is drawn. */
export type GraphNode = { path: string; hop: number; layer?: number; folder?: Folder }
/** A folder drawn as one item. `path` is unique, and `files` lists what it holds, busiest first. */
export type Folder = { path: string; name: string; files: string[] }
export type GraphEdge = { from: string; to: string }
/** Layers from `loose` on hold items that nothing links to. */
export type Neighbourhood = { nodes: GraphNode[]; edges: GraphEdge[]; hiddenCount: number; loose?: number }

export const fileName = (path: string) => path.split('/').pop() ?? path
export const folderName = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/'))) || '/'
export const plural = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`

export function neighbourhood(repo: RepoModel, selected: string, limits: number[]): Neighbourhood {
  const outgoing = new Map<string, string[]>()
  const incoming = new Map<string, string[]>()
  const push = (map: Map<string, string[]>, key: string, value: string) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]) }
  for (const edge of repo.edges) { push(outgoing, edge.from, edge.to); push(incoming, edge.to, edge.from) }

  const nodes: GraphNode[] = [{ path: selected, hop: 0 }]
  const seen = new Set([selected])
  let hiddenCount = 0
  const frontier = { 1: [selected], [-1]: [selected] } as Record<number, string[]>
  // Both directions advance together, so a file in an import cycle lands on its nearest side.
  limits.forEach((limit, index) => {
    for (const side of [1, -1]) {
      const adjacency = side === 1 ? outgoing : incoming
      const found: string[] = []
      for (const path of frontier[side]) for (const next of adjacency.get(path) ?? []) if (!seen.has(next)) { seen.add(next); found.push(next) }
      const shown = found.slice(0, limit)
      hiddenCount += found.length - shown.length
      shown.forEach((path) => nodes.push({ path, hop: side * (index + 1) }))
      frontier[side] = shown
    }
  })
  const visible = new Set(nodes.map((node) => node.path))
  return { nodes, edges: repo.edges.filter((edge) => edge.from !== edge.to && visible.has(edge.from) && visible.has(edge.to)), hiddenCount }
}

/** Breadth-first search over relative imports: the first path found is a shortest one. */
export function tracePath(repo: RepoModel, start: string, end: string) {
  const known = new Set(repo.files.map((file) => file.path))
  if (!known.has(start) || !known.has(end)) return []
  if (start === end) return [start]
  const adjacency = new Map<string, string[]>()
  for (const edge of repo.edges) { const list = adjacency.get(edge.from); if (list) list.push(edge.to); else adjacency.set(edge.from, [edge.to]) }
  const queue = [start]
  const previous = new Map<string, string | null>([[start, null]])
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]
    for (const next of adjacency.get(current) ?? []) {
      if (previous.has(next)) continue
      previous.set(next, current)
      if (next === end) {
        const result = [end]
        let node: string | null | undefined = current
        while (node) { result.unshift(node); node = previous.get(node) }
        return result
      }
      queue.push(next)
    }
  }
  return []
}

/** The files most other files touch, tests aside: usually the quickest way into an unfamiliar codebase. */
export function mostConnected(repo: RepoModel, limit: number) {
  const totals = new Map<string, { path: string; usedBy: number; imports: number }>()
  const tests = new Set(repo.tests)
  const entry = (path: string) => { let item = totals.get(path); if (!item) totals.set(path, item = { path, usedBy: 0, imports: 0 }); return item }
  for (const edge of repo.edges) if (!tests.has(edge.from) && !tests.has(edge.to)) { entry(edge.from).imports++; entry(edge.to).usedBy++ }
  return [...totals.values()].sort((a, b) => (b.usedBy + b.imports) - (a.usedBy + a.imports) || b.usedBy - a.usedBy).slice(0, limit)
}

/** A good first file to show: the one with the most links on its weaker side, so both directions are visible. */
export function startingFile(repo: RepoModel) {
  const both = mostConnected(repo, Infinity).sort((a, b) => Math.min(b.usedBy, b.imports) - Math.min(a.usedBy, a.imports))
  const best = both[0]
  return best && Math.min(best.usedBy, best.imports) > 0 ? best.path : repo.entrypoints[0] ?? repo.routes[0]?.file ?? best?.path ?? repo.files[0]?.path ?? ''
}

/** The file furthest from `start` by shortest path, which makes the most informative default trace. */
export function furthestFrom(repo: RepoModel, start: string) {
  const adjacency = new Map<string, string[]>()
  for (const edge of repo.edges) { const list = adjacency.get(edge.from); if (list) list.push(edge.to); else adjacency.set(edge.from, [edge.to]) }
  const seen = new Set([start])
  const queue = [start]
  for (let head = 0; head < queue.length; head++) for (const next of adjacency.get(queue[head]) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next) }
  return queue[queue.length - 1]
}

const MAX_LAYERS = 7

/** Gives each item in `ranked` a column, so that importers come before what they import. */
function layersOf(ranked: string[], outgoing: Map<string, string[]>, imported: Set<string>) {
  // Depth-first order puts importers before what they import. Files only reachable through a cycle start last.
  const seen = new Set<string>()
  const finished: string[] = []
  for (const root of [...ranked.filter((path) => !imported.has(path)), ...ranked]) {
    if (seen.has(root)) continue
    seen.add(root)
    const work = [{ path: root, next: 0 }]
    while (work.length) {
      const frame = work[work.length - 1]
      const target = outgoing.get(frame.path)?.[frame.next++]
      if (target === undefined) { finished.push(frame.path); work.pop() } else if (!seen.has(target)) { seen.add(target); work.push({ path: target, next: 0 }) }
    }
  }
  // Each file sits one layer past its furthest importer, so links read in one direction unless they close a loop.
  const position = new Map(finished.reverse().map((path, index) => [path, index]))
  const layers = new Map<string, number>()
  let deepest = 0
  for (const path of position.keys()) {
    const layer = layers.get(path) ?? 0
    layers.set(path, layer)
    deepest = Math.max(deepest, layer)
    for (const target of outgoing.get(path) ?? []) if (position.get(target)! > position.get(path)!) layers.set(target, Math.max(layers.get(target) ?? 0, layer + 1))
  }
  // Deep projects share layers rather than stretching past the screen.
  if (deepest >= MAX_LAYERS) for (const [path, layer] of layers) layers.set(path, Math.floor((layer * MAX_LAYERS) / (deepest + 1)))
  return layers
}

/** Files layered so that importers come before what they import, with unlinked files in a last layer if there is room. */
export function wholeProject(repo: RepoModel, selected: string, limit: number): Neighbourhood {
  const outgoing = new Map<string, string[]>()
  const imported = new Set<string>()
  const linked = new Set<string>()
  for (const { from, to } of repo.edges) { const list = outgoing.get(from); if (list) list.push(to); else outgoing.set(from, [to]); imported.add(to); linked.add(from).add(to) }

  const ranked = mostConnected(repo, Infinity).map((item) => item.path)
  const known = new Set(ranked)
  for (const path of linked) if (!known.has(path)) ranked.push(path)
  const layers = layersOf(ranked, outgoing, imported)
  const usedBy = new Set(repo.edges.filter((edge) => edge.to === selected).map((edge) => edge.from))
  const imports = new Set(outgoing.get(selected))
  const hop = (path: string) => imports.has(path) ? 1 : usedBy.has(path) ? -1 : UNRELATED
  const loose = Math.max(-1, ...layers.values()) + 1
  for (const file of repo.files) { if (ranked.length >= limit) break; if (!layers.has(file.path)) ranked.push(file.path) }
  const chosen = ranked.slice(0, limit)
  const nodes: GraphNode[] = [{ path: selected, hop: 0, layer: layers.get(selected) ?? loose }]
  // Paths are sorted so that files keep their place when the selection changes.
  for (const path of chosen.filter((item) => item !== selected).sort()) nodes.push({ path, hop: hop(path), layer: layers.get(path) ?? loose })
  const visible = new Set(nodes.map((node) => node.path))
  return { nodes, edges: repo.edges.filter((edge) => visible.has(edge.from) && visible.has(edge.to)), hiddenCount: repo.files.length - nodes.length, loose }
}

/** Splits the project into at most `limit` folders, opening the fullest ones first. Tests are left in place. */
export function foldersOf(repo: RepoModel, limit: number): Folder[] {
  const rank = new Map(mostConnected(repo, Infinity).map((item, index) => [item.path, index]))
  // An `own` group holds the files directly inside a folder, and cannot be opened further.
  type Group = { dir: string; own: boolean; files: string[] }
  let groups: Group[] = [{ dir: '', own: false, files: repo.files.map((file) => file.path) }]
  const closed = new Set<Group>()
  for (;;) {
    const next = groups.filter((group) => !group.own && !closed.has(group)).sort((a, b) => b.files.length - a.files.length)[0]
    if (!next) break
    const parts = new Map<string, Group>()
    for (const path of next.files) {
      const rest = path.slice(next.dir ? next.dir.length + 1 : 0)
      const slash = rest.indexOf('/')
      const own = slash < 0
      const dir = own ? next.dir : `${next.dir ? `${next.dir}/` : ''}${rest.slice(0, slash)}`
      const key = own ? '' : dir
      const part = parts.get(key)
      if (part) part.files.push(path); else parts.set(key, { dir, own, files: [path] })
    }
    if (groups.length - 1 + parts.size > limit) closed.add(next)
    else groups = groups.flatMap((group) => group === next ? [...parts.values()] : [group])
  }
  // The last part of a path says the most, so the parent is only added to tell two folders apart.
  const last = (dir: string) => dir.split('/').pop()!
  const shared = (dir: string) => groups.filter((group) => last(group.dir) === last(dir)).length > 1
  return groups.filter((group) => group.files.length).map(({ dir, files }) => ({
    path: `${dir}/`,
    name: dir ? shared(dir) ? dir.split('/').slice(-2).join('/') : last(dir) : 'top level',
    files: files.sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a.localeCompare(b)),
  }))
}

/** The project as folders, with a link wherever a file in one imports a file in another. */
export function folderGraph(repo: RepoModel, selected: string, limit: number): Neighbourhood {
  const folders = foldersOf(repo, limit)
  const owner = new Map(folders.flatMap((folder) => folder.files.map((file) => [file, folder.path] as const)))
  const outgoing = new Map<string, string[]>()
  const imported = new Set<string>()
  const edges = new Map<string, GraphEdge>()
  for (const edge of repo.edges) {
    const from = owner.get(edge.from)!, to = owner.get(edge.to)!
    if (from === to || edges.has(`${from}|${to}`)) continue
    edges.set(`${from}|${to}`, { from, to })
    const list = outgoing.get(from)
    if (list) list.push(to); else outgoing.set(from, [to])
    imported.add(to)
  }
  const ranked = [...folders].sort((a, b) => b.files.length - a.files.length).map((folder) => folder.path)
  const layers = layersOf(ranked.filter((path) => outgoing.has(path) || imported.has(path)), outgoing, imported)
  // Folders with no links stand after the rest, a few to a column.
  const loose = Math.max(-1, ...layers.values()) + 1
  ranked.filter((path) => !layers.has(path)).forEach((path, index) => layers.set(path, loose + Math.floor(index / 5)))
  const current = owner.get(selected) ?? ranked[0]
  const hop = (path: string) => path === current ? 0 : edges.has(`${current}|${path}`) ? 1 : edges.has(`${path}|${current}`) ? -1 : UNRELATED
  const nodes = folders.map((folder) => ({ path: folder.path, hop: hop(folder.path), layer: layers.get(folder.path), folder })).sort((a, b) => Math.abs(a.hop) - Math.abs(b.hop) || a.path.localeCompare(b.path))
  return { nodes, edges: [...edges.values()], hiddenCount: repo.files.length - owner.size, loose }
}

/** Groups of files that import each other in a loop, each with one concrete loop to follow. Type-only imports vanish when compiled, so they are left out. */
export function importCycles(repo: RepoModel) {
  const adjacency = new Map<string, string[]>()
  for (const { from, to, typeOnly } of repo.edges) if (!typeOnly) { const list = adjacency.get(from); if (list) list.push(to); else adjacency.set(from, [to]) }
  const order = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const active = new Set<string>()
  const groups: string[][] = []
  // Tarjan's algorithm with an explicit stack, so long import chains cannot overflow the call stack.
  for (const root of adjacency.keys()) {
    if (order.has(root)) continue
    const work: { path: string; next: number }[] = [{ path: root, next: 0 }]
    while (work.length) {
      const frame = work[work.length - 1]
      const { path } = frame
      if (frame.next === 0) { order.set(path, order.size); low.set(path, order.get(path)!); stack.push(path); active.add(path) }
      const target = adjacency.get(path)?.[frame.next++]
      if (target !== undefined) {
        if (!order.has(target)) work.push({ path: target, next: 0 })
        else if (active.has(target)) low.set(path, Math.min(low.get(path)!, order.get(target)!))
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent) low.set(parent.path, Math.min(low.get(parent.path)!, low.get(path)!))
      if (low.get(path) !== order.get(path)) continue
      const group: string[] = []
      let member: string
      do { member = stack.pop()!; active.delete(member); group.push(member) } while (member !== path)
      if (group.length > 1) groups.push(group)
    }
  }
  return groups.map((group) => {
    const members = new Set(group)
    const start = [...group].sort()[0]
    const previous = new Map<string, string>()
    const queue = [start]
    let last = start
    search: for (let head = 0; head < queue.length; head++) for (const next of adjacency.get(queue[head]) ?? []) {
      if (next === start) { last = queue[head]; break search }
      if (members.has(next) && !previous.has(next)) { previous.set(next, queue[head]); queue.push(next) }
    }
    const loop = [last]
    while (loop[0] !== start) loop.unshift(previous.get(loop[0])!)
    return { files: group.length, loop }
  }).sort((a, b) => b.files - a.files)
}

/** Code that no mapped file imports, leaving out files that tools and frameworks load by name. */
export function unimportedFiles(repo: RepoModel) {
  const reached = new Set([...repo.edges.map((edge) => edge.to), ...repo.entrypoints, ...repo.loaded, ...repo.tests, ...repo.routes.map((route) => route.file)])
  const byConvention = /\.d\.[cm]?ts$|\.config\.[cm]?[jt]s$|\.(stories|setup|mock|bench)\.|(^|\/)(scripts?|bin|e2e|cypress|__mocks__|\.[^/]+)\/|(^|\/)(layout|template|loading|error|not-found|global-error|default|middleware|proxy|instrumentation|instrumentation-client|sitemap|robots|manifest|opengraph-image|icon|_app|_document|_error|sw|service-worker)\.[cm]?[jt]sx?$/i
  return repo.files.filter((file) => /\.([cm]?[jt]s|[jt]sx|vue|svelte|astro|rs)$/i.test(file.path) && !reached.has(file.path) && !byConvention.test(file.path)).map((file) => file.path)
}
