import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useReducedMotion } from 'motion/react'
import { Minus, Plus, RotateCcw, RotateCw, Scan } from 'lucide-react'
import type { RepoFile, RepoModel } from '../analyzer'
import { fileName, neighbourhood } from '../graph'
import { createGraphScene, type GraphScene } from './graphScene'

const HOP_NAMES: Record<number, string> = { [-2]: '2 hops', [-1]: 'Used by', 0: 'Selected', 1: 'Imports', 2: '2 hops' }

type Props = { repo: RepoModel; selected: RepoFile; onSelect: (path: string) => void; onUnavailable: () => void }

export default function ThreeGraph({ repo, selected, onSelect, onUnavailable }: Props) {
  const reduceMotion = Boolean(useReducedMotion())
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef(new Map<string, HTMLElement>())
  const scene = useRef<GraphScene | null>(null)
  const callbacks = useRef({ onSelect, onUnavailable })
  callbacks.current = { onSelect, onUnavailable }
  const graph = useMemo(() => neighbourhood(repo, selected.path, [7, 7]), [repo, selected.path])
  const hops = [...new Set(graph.nodes.map((node) => node.hop))]
  const track = (key: string) => (element: HTMLElement | null) => { if (element) labels.current.set(key, element); else labels.current.delete(key) }

  useLayoutEffect(() => {
    try {
      scene.current = createGraphScene(host.current!, labels.current, {
        reduceMotion,
        onSelect: (path) => callbacks.current.onSelect(path),
        onHover: (path) => scene.current?.setHover(path),
        onLost: () => callbacks.current.onUnavailable(),
      })
    } catch { callbacks.current.onUnavailable(); return }
    return () => { scene.current?.dispose(); scene.current = null }
  }, [reduceMotion])

  useEffect(() => { scene.current?.setGraph(graph) }, [graph, reduceMotion])

  return <div className="map-stage three-stage" role="group" aria-label={`3D dependency map for ${selected.path}`}>
    <div className="three-host" ref={host}>
      {hops.map((hop) => <span key={`hop:${hop}`} ref={track(`hop:${hop}`)} className="three-heading">{HOP_NAMES[hop]}</span>)}
      {graph.nodes.map((node) => <button key={node.path} ref={track(node.path)} className="three-label" data-hop={Math.sign(node.hop)} data-far={Math.abs(node.hop) > 1 || undefined} aria-current={node.hop === 0 || undefined} aria-label={`${node.path}, ${node.hop === 0 ? 'selected' : `${Math.abs(node.hop)} ${Math.abs(node.hop) === 1 ? 'hop' : 'hops'} ${node.hop < 0 ? 'upstream' : 'downstream'}`}`} title={node.path} onClick={() => onSelect(node.path)} onPointerEnter={() => scene.current?.setHover(node.path)} onPointerLeave={() => scene.current?.setHover(null)} onFocus={() => scene.current?.setHover(node.path)} onBlur={() => scene.current?.setHover(null)}>{fileName(node.path)}</button>)}
    </div>
    {graph.nodes.length === 1 && <p className="three-message">No relative imports connect to this file.</p>}
    <div className="three-tools" role="group" aria-label="3D view controls">
      <button className="icon-button" aria-label="Rotate left" title="Rotate left" onClick={() => scene.current?.rotateBy(-0.3)}><RotateCw size={16} /></button>
      <button className="icon-button" aria-label="Rotate right" title="Rotate right" onClick={() => scene.current?.rotateBy(0.3)}><RotateCcw size={16} /></button>
      <button className="icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => scene.current?.zoomBy(1 / 1.25)}><Minus size={16} /></button>
      <button className="icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => scene.current?.zoomBy(1.25)}><Plus size={16} /></button>
      <button className="icon-button" aria-label="Reset view" title="Reset view" onClick={() => scene.current?.reset()}><Scan size={16} /></button>
    </div>
    <p className="three-hint">Drag to orbit. Select a file to recenter.{graph.hiddenCount > 0 && ` ${graph.hiddenCount} more nearby ${graph.hiddenCount === 1 ? 'file is' : 'files are'} not drawn.`}</p>
  </div>
}
