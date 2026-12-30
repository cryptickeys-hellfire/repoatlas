import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { Minus, Pause, Play, Plus, RotateCcw, RotateCw, Scan } from 'lucide-react'
import type { RepoFile, RepoModel } from '../analyzer'
import { fileName, folderGraph, neighbourhood, plural, UNRELATED, wholeProject } from '../graph'
import { createGraphScene, type GraphScene } from './graphScene'

const HOP_NAMES: Record<number, string> = { [-2]: 'Indirectly used by', [-1]: 'Used by', 0: 'Selected', 1: 'Imports', 2: 'Indirect imports' }

// Larger maps stay still: redrawing them nonstop is slow, and their names would flicker.
const DRIFT_LIMIT = 40
// Remembered while the page is open, so switching to 2D and back doesn't restart it.
let driftWanted = true

export type MapScope = 'near' | 'folders' | 'all'
type Props = { repo: RepoModel; selected: RepoFile; onSelect: (path: string) => void; onUnavailable: () => void; scope: MapScope }

export default function ThreeGraph({ repo, selected, onSelect, onUnavailable, scope }: Props) {
  const reduceMotion = Boolean(useReducedMotion())
  const [drift, setDrift] = useState(driftWanted)
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef(new Map<string, HTMLElement>())
  const scene = useRef<GraphScene | null>(null)
  const callbacks = useRef({ pick: onSelect, onUnavailable })
  const graph = useMemo(() => scope === 'all' ? wholeProject(repo, selected.path, 240) : scope === 'folders' ? folderGraph(repo, selected.path, 20) : neighbourhood(repo, selected.path, [7, 7]), [repo, selected.path, scope])
  const canDrift = !reduceMotion && graph.nodes.length > 1 && graph.nodes.length <= DRIFT_LIMIT
  const hops = [...new Set(graph.nodes.map((node) => node.layer ?? node.hop))]
  // Folders open on their busiest file, so the rest of the page has something to show.
  const pick = (path: string) => onSelect(graph.nodes.find((node) => node.path === path)?.folder?.files[0] ?? path)
  callbacks.current = { pick, onUnavailable }
  const track = (key: string) => (element: HTMLElement | null) => { if (element) labels.current.set(key, element); else labels.current.delete(key) }

  useLayoutEffect(() => {
    try {
      scene.current = createGraphScene(host.current!, labels.current, {
        reduceMotion,
        onSelect: (path) => callbacks.current.pick(path),
        onHover: (path) => scene.current?.setHover(path),
        onLost: () => callbacks.current.onUnavailable(),
      })
    } catch { callbacks.current.onUnavailable(); return }
    return () => { scene.current?.dispose(); scene.current = null }
  }, [reduceMotion])

  useEffect(() => { scene.current?.setGraph(graph, scope) }, [graph, reduceMotion])
  useEffect(() => { scene.current?.setDrift(drift && canDrift) }, [drift, canDrift, reduceMotion])

  return <div className="map-stage three-stage" role="group" aria-label={`3D dependency map for ${selected.path}`}>
    <div className="three-host" ref={host}>
      {hops.map((hop) => <span key={`hop:${hop}`} ref={track(`hop:${hop}`)} className="three-heading">{scope !== 'near' ? graph.loose !== undefined && hop >= graph.loose ? (hop === graph.loose ? 'Not linked' : '') : (hop === 0 ? 'Start' : `Level ${hop}`) : HOP_NAMES[hop]}</span>)}
      {graph.nodes.map((node) => <button key={node.path} ref={track(node.path)} className="three-label" data-far={Math.abs(node.hop) > 1 || undefined} aria-current={node.hop === 0 || undefined} aria-label={`${node.folder ? `${node.folder.path} folder, ${plural(node.folder.files.length, 'file')}` : node.path}, ${node.hop === 0 ? 'selected' : node.hop === UNRELATED ? 'not directly linked' : `${Math.abs(node.hop)} ${Math.abs(node.hop) === 1 ? 'hop' : 'hops'} ${node.hop < 0 ? 'upstream' : 'downstream'}`}`} title={node.folder ? `${node.folder.path} (${plural(node.folder.files.length, 'file')})` : node.path} onClick={() => pick(node.path)} onPointerEnter={() => scene.current?.setHover(node.path)} onPointerLeave={() => scene.current?.setHover(null)} onFocus={() => scene.current?.setHover(node.path)} onBlur={() => scene.current?.setHover(null)}>{node.folder ? <>{node.folder.name}<small>{node.folder.files.length}</small></> : fileName(node.path)}</button>)}
    </div>
    {graph.nodes.length === 1 && <p className="three-message">Nothing links to this file, or RepoAtlas can’t see the link.</p>}
    <div className="three-tools" role="group" aria-label="3D view controls">
      {canDrift && <button className="icon-button" aria-label={drift ? 'Pause movement' : 'Play movement'} title={drift ? 'Pause movement' : 'Play movement'} onClick={() => { driftWanted = !drift; setDrift(!drift) }}>{drift ? <Pause size={16} /> : <Play size={16} />}</button>}
      <button className="icon-button" aria-label="Rotate left" title="Rotate left" onClick={() => scene.current?.rotateBy(-0.3)}><RotateCw size={16} /></button>
      <button className="icon-button" aria-label="Rotate right" title="Rotate right" onClick={() => scene.current?.rotateBy(0.3)}><RotateCcw size={16} /></button>
      <button className="icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => scene.current?.zoomBy(1 / 1.25)}><Minus size={16} /></button>
      <button className="icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => scene.current?.zoomBy(1.25)}><Plus size={16} /></button>
      <button className="icon-button" aria-label="Reset view" title="Reset view" onClick={() => scene.current?.reset()}><Scan size={16} /></button>
    </div>
    <p className="three-hint">{scope === 'all' ? 'Files come before what they import.' : scope === 'folders' ? 'Select a folder to open its busiest file.' : 'Drag to orbit. Select a file to recenter.'}{graph.hiddenCount > 0 && ` ${graph.hiddenCount} ${scope === 'all' ? 'less connected' : 'more nearby'} ${graph.hiddenCount === 1 ? 'file is' : 'files are'} not drawn.`}</p>
  </div>
}
