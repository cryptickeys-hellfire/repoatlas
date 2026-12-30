import { Component, lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { ArrowDown } from 'lucide-react'
import type { RepoFile, RepoModel } from '../analyzer'
import { fileName, folderName, neighbourhood, plural } from '../graph'
import type { MapScope } from './ThreeGraph'
import { Drawing, PanelHeader } from './ui'

const ThreeGraph = lazy(() => import('./ThreeGraph'))
const ROW = 52
const LIMIT = 7
const SCOPES: { id: MapScope; label: string }[] = [{ id: 'near', label: 'Nearby' }, { id: 'folders', label: 'Folders' }, { id: 'all', label: 'All files' }]

type MapProps = { repo: RepoModel; selected: RepoFile; onSelect: (path: string) => void }

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; disabled?: boolean }[]; onChange: (id: T) => void }) {
  // layoutDependency keeps the thumb still when something else on the page pushes it around.
  return <div className="segmented" role="group" aria-label={label}>{options.map((item) => <button key={item.id} aria-pressed={value === item.id} disabled={item.disabled} onClick={() => onChange(item.id)}>{value === item.id && <motion.i className="segmented-thumb" layoutId={label} layoutDependency={value} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }} />}<span>{item.label}</span></button>)}</div>
}

/** Falls back to 2D if the 3D chunk fails to download or the scene throws. */
class GraphBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onError() }
  render() { return this.state.failed ? null : this.props.children }
}

export function DependencyMap({ repo, selected, onSelect, onShowModule, onShowSource }: MapProps & { onShowModule: () => void; onShowSource: () => void }) {
  const [mode, setMode] = useState<'2d' | '3d'>(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? '2d' : '3d')
  const [scope, setScope] = useState<MapScope>(repo.edges.length ? 'near' : 'folders')
  const [unavailable, setUnavailable] = useState(false)
  const shown = unavailable ? '2d' : mode
  const usedBy = repo.edges.filter((edge) => edge.to === selected.path).length
  return <section className="panel map-panel" aria-label="Dependency map">
    <PanelHeader title="Dependency map" action={<div className="map-switches">{shown === '3d' && <Segmented label="Map scope" value={scope} options={SCOPES} onChange={setScope} />}<Segmented label="Map style" value={shown} options={[{ id: '2d', label: '2D' }, { id: '3d', label: '3D', disabled: unavailable }]} onChange={setMode} /></div>} />
    {unavailable && <p className="map-note" role="status">3D needs WebGL, which isn’t available in this browser. Showing the 2D map.</p>}
    {shown === '3d'
      ? <GraphBoundary onError={() => setUnavailable(true)}><Suspense fallback={<div className="map-stage map-loading"><Drawing />Loading 3D map</div>}><ThreeGraph repo={repo} selected={selected} onSelect={onSelect} scope={scope} onUnavailable={() => setUnavailable(true)} /></Suspense></GraphBoundary>
      : <FlatGraph repo={repo} selected={selected} onSelect={onSelect} onShowModule={onShowModule} />}
    <div className="map-footer"><div className="map-selection"><code>{selected.path}</code><span><i className="key key-in" />Used by {plural(usedBy, 'file')}</span><span><i className="key key-out" />Imports {plural(selected.dependencies.length, 'file')}</span></div><button className="button" onClick={onShowSource}>View source</button></div>
  </section>
}

function FlatGraph({ repo, selected, onSelect, onShowModule }: MapProps & { onShowModule: () => void }) {
  const { left, right } = useMemo(() => {
    const { nodes } = neighbourhood(repo, selected.path, [Infinity])
    return { left: nodes.filter((node) => node.hop === -1).map((node) => node.path), right: nodes.filter((node) => node.hop === 1).map((node) => node.path) }
  }, [repo, selected.path])
  const rows = (count: number) => Math.min(count, LIMIT) + (count > LIMIT ? 1 : 0)
  const column = (paths: string[], side: 'in' | 'out') => <div className={`flat-column flat-${side}`}>
    <h3>{side === 'in' ? 'Used by' : 'Imports'}</h3>
    <div className="flat-nodes">{paths.slice(0, LIMIT).map((path) => <button key={path} className="flat-node" title={path} onClick={() => onSelect(path)}><strong>{fileName(path)}</strong><small>{folderName(path)}</small></button>)}
      {paths.length > LIMIT && <button className="flat-node flat-more" onClick={onShowModule}>{paths.length - LIMIT} more in Modules</button>}
      {!paths.length && <p className="flat-none">{side === 'in' ? 'No local file imports this.' : 'No local imports.'}</p>}</div>
  </div>
  // Rows have a fixed height, so the connector geometry needs no DOM measurement.
  const links = (count: number, side: 'in' | 'out') => { const height = Math.max(count, 1) * ROW; return <svg key={selected.path} className={`flat-links flat-links-${side}`} style={{ height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">{Array.from({ length: count }, (_, index) => { const y = index * ROW + ROW / 2; const mid = height / 2; return <path key={index} vectorEffect="non-scaling-stroke" d={side === 'in' ? `M0 ${y}C50 ${y} 50 ${mid} 100 ${mid}` : `M0 ${mid}C50 ${mid} 50 ${y} 100 ${y}`} /> })}</svg> }
  return <div className="map-stage flat-graph">
    {column(left, 'in')}{links(rows(left.length), 'in')}<ArrowDown className="flat-arrow" size={16} aria-hidden="true" />
    <div className="flat-column flat-center"><h3>Selected</h3><div className="flat-nodes"><div className="flat-node flat-selected" title={selected.path}><strong>{fileName(selected.path)}</strong><small>{folderName(selected.path)}</small></div></div></div>
    <ArrowDown className="flat-arrow" size={16} aria-hidden="true" />{links(rows(right.length), 'out')}{column(right, 'out')}
  </div>
}
