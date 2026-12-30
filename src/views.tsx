import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowRight, Boxes, ChevronDown, Command, GitFork, LogIn, Route, TestTube2 } from 'lucide-react'
import type { RepoFile, RepoModel } from './analyzer'
import { fileName, folderName, plural, tracePath } from './graph'
import { DependencyMap } from './components/DependencyMap'
import { SourcePanel } from './components/SourcePreview'
import { EmptyState, FileIcon, FileLabel, FileRow, PanelHeader } from './components/ui'

export type View = 'overview' | 'routes' | 'modules' | 'tests'
type ViewProps = { repo: RepoModel; selected?: RepoFile; onSelect: (path: string) => void; onView: (view: View) => void }

/** Brings a panel into view when it sits outside the window, as details do on small screens. */
function reveal(id: string, always = false) {
  requestAnimationFrame(() => {
    const element = document.getElementById(id)
    if (!element) return
    const { top } = element.getBoundingClientRect()
    if (!always && top >= 0 && top < window.innerHeight * 0.75) return
    element.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    element.focus({ preventScroll: true })
  })
}

export function Overview({ repo, selected, onSelect, onView }: ViewProps) {
  return <div className="stack">
    <div className="grid grid-map">
      {selected && <DependencyMap repo={repo} selected={selected} onSelect={onSelect} onShowModule={() => onView('modules')} onShowSource={() => reveal('overview-source', true)} />}
      <section className="panel files-panel" aria-label="Files"><PanelHeader title="Files" meta={String(repo.files.length)} /><div className="rows rows-scroll">{repo.files.map((file) => <FileRow key={file.path} file={file} selected={file.path === selected?.path} onSelect={onSelect} meta={file.role} />)}</div></section>
    </div>
    <TracePanel repo={repo} selected={selected} onSelect={onSelect} />
    <div className="grid grid-source">
      <SourcePanel file={selected} id="overview-source" />
      <section className="panel" aria-label="Routes"><PanelHeader title="Routes" meta={String(repo.routes.length)} action={repo.routes.length > 0 && <button className="link-button" onClick={() => onView('routes')}>View all<ArrowRight size={14} aria-hidden="true" /></button>} />
        {repo.routes.length ? <div className="rows">{repo.routes.slice(0, 7).map((route) => <button className="row" key={`${route.path}|${route.file}`} aria-current={route.file === selected?.path || undefined} onClick={() => onSelect(route.file)}><Route className="file-icon" size={16} aria-hidden="true" /><span className="file-label"><strong>{route.path}</strong><small>{route.file}</small></span><span className="row-meta">{route.kind}</span></button>)}</div> : <EmptyState icon={<Route size={20} />} title="No routes found" text="RepoAtlas recognises Next.js pages and common React Router declarations." />}
      </section>
    </div>
  </div>
}

function TracePanel({ repo, selected, onSelect }: Pick<ViewProps, 'repo' | 'selected' | 'onSelect'>) {
  // Several routes can share one file, and the trace starts from files, so list each file once.
  const starts = useMemo(() => {
    const byFile = new Map<string, string[]>()
    for (const route of repo.routes) byFile.set(route.file, [...(byFile.get(route.file) ?? []), route.path])
    return [...byFile].map(([file, paths]) => ({ file, label: `${[...new Set(paths)].join(', ')} (${file})` }))
  }, [repo])
  const [start, setStart] = useState(() => repo.routes.find((route) => route.path === '/')?.file ?? repo.routes[0]?.file ?? repo.entrypoints[0] ?? repo.files[0]?.path ?? '')
  const [end, setEnd] = useState(() => repo.files.find((file) => /(^|\/)(http|client|database|db|projects|data)\.[jt]sx?$/i.test(file.path))?.path ?? repo.files.at(-1)?.path ?? '')
  const path = useMemo(() => tracePath(repo, start, end), [repo, start, end])
  const others = repo.files.filter((file) => !starts.some((item) => item.file === file.path))
  return <section className="panel trace-panel" aria-label="Import trace">
    <PanelHeader title="Trace a route to a module" />
    <div className="trace-controls">
      <label><span>Start from</span><span className="select"><select value={start} onChange={(event) => setStart(event.target.value)}>{starts.length > 0 && <optgroup label="Routes">{starts.map((item) => <option value={item.file} key={item.file}>{item.label}</option>)}</optgroup>}<optgroup label={starts.length ? 'Other files' : 'Files'}>{others.map((file) => <option key={file.path}>{file.path}</option>)}</optgroup></select><ChevronDown size={16} aria-hidden="true" /></span></label>
      <label><span>Follow to</span><span className="select"><select value={end} onChange={(event) => setEnd(event.target.value)}>{repo.files.map((file) => <option key={file.path}>{file.path}</option>)}</select><ChevronDown size={16} aria-hidden="true" /></span></label>
      <p className="trace-count" role="status">{path.length ? <><strong>{path.length - 1}</strong> {path.length === 2 ? 'hop' : 'hops'}, shortest path</> : 'No path found'}</p>
    </div>
    {path.length ? <ol className="trace-steps">{path.map((step, index) => <li key={step}>
      {index > 0 && <span className="trace-link" aria-hidden="true"><ArrowRight size={16} /><ArrowDown size={16} /></span>}
      <button className="trace-step" title={step} aria-current={step === selected?.path || undefined} onClick={() => onSelect(step)}><span className="trace-number">{index + 1}</span><span className="file-label"><strong>{fileName(step)}</strong><small>{folderName(step)}</small></span></button>
    </li>)}</ol> : <EmptyState icon={<GitFork size={20} />} title="These files aren’t connected" text="No chain of relative imports leads from the first file to the second. Try another destination, or swap them." action={<button className="button" onClick={() => { setStart(end); setEnd(start) }}>Swap files</button>} />}
  </section>
}

function OpenInMap({ onView }: { onView: (view: View) => void }) { return <button className="link-button" onClick={() => onView('overview')}>Show in map<ArrowRight size={14} aria-hidden="true" /></button> }

export function RoutesView({ repo, selected, onSelect, onView }: ViewProps) {
  const pick = (path: string) => { onSelect(path); reveal('routes-source') }
  return <div className="grid grid-detail"><div className="stack">
    <section className="panel" aria-label="Detected routes"><PanelHeader title="Detected routes" meta={String(repo.routes.length)} />
      {repo.routes.length ? <div className="rows">{repo.routes.map((route) => <button className="row route-row" key={`${route.path}|${route.file}`} aria-current={route.file === selected?.path || undefined} onClick={() => pick(route.file)}><strong className="route-path">{route.path}</strong><code>{route.file}</code><span className="row-meta">{route.kind}</span></button>)}</div> : <EmptyState icon={<Route size={20} />} title="No routes found" text="RepoAtlas recognises Next.js app and pages files, and <Route path element> declarations in React Router." action={<button className="button" onClick={() => onView('modules')}>Browse modules</button>} />}
    </section>
    <section className="panel" aria-label="Entry points"><PanelHeader title="Likely entry points" meta={String(repo.entrypoints.length)} />
      {repo.entrypoints.length ? <div className="rows">{repo.entrypoints.map((path) => <button key={path} className="row" aria-current={path === selected?.path || undefined} onClick={() => pick(path)}><LogIn className="file-icon" size={16} aria-hidden="true" /><FileLabel path={path} /></button>)}</div> : <EmptyState icon={<LogIn size={20} />} title="No entry points found" text="RepoAtlas looks for files named app, index, main, server, or cli." />}
    </section></div>
    <SourcePanel file={selected} id="routes-source" action={<OpenInMap onView={onView} />} />
  </div>
}

const GROUPS: [role: string, label: string][] = [['Route', 'Routes'], ['Component', 'Components'], ['Hook', 'Hooks'], ['Service', 'Services'], ['Types', 'Types'], ['Test', 'Tests'], ['Config', 'Config'], ['Styles', 'Styles'], ['Module', 'Other modules']]

export function ModulesView({ repo, selected, onSelect, onView }: ViewProps) {
  return <div className="grid grid-detail">
    <section className="panel" aria-label="Repository files"><PanelHeader title="Files by role" meta={String(repo.files.length)} />
      <div className="module-groups">{GROUPS.map(([role, label]) => { const files = repo.files.filter((file) => file.role === role); if (!files.length) return null; return <details open key={role}><summary><ChevronDown size={16} aria-hidden="true" />{label}<span>{files.length}</span></summary><div className="rows">{files.map((file) => <FileRow key={file.path} file={file} selected={file.path === selected?.path} onSelect={(path) => { onSelect(path); reveal('module-detail') }} meta={file.dependencies.length ? plural(file.dependencies.length, 'import') : ''} />)}</div></details> })}</div>
    </section>
    <section className="panel module-detail" id="module-detail" tabIndex={-1} aria-label="Selected module">{selected ? <ModuleDetail file={selected} repo={repo} onSelect={onSelect} onView={onView} /> : <EmptyState icon={<Boxes size={20} />} title="No module selected" text="Pick a file to see its exports and connections." />}</section>
  </div>
}

function ModuleDetail({ file, repo, onSelect, onView }: { file: RepoFile; repo: RepoModel; onSelect: (path: string) => void; onView: (view: View) => void }) {
  const consumers = repo.edges.filter((edge) => edge.to === file.path).map((edge) => edge.from)
  const connections = (paths: string[], empty: string) => paths.length ? <div className="rows">{paths.map((path) => <button className="row" key={path} title={path} onClick={() => onSelect(path)}><FileIcon path={path} /><FileLabel path={path} /></button>)}</div> : <p className="detail-empty">{empty}</p>
  return <>
    <PanelHeader title={fileName(file.path)} meta={file.role} action={<OpenInMap onView={onView} />} />
    <div className="source-path"><code>{file.path}</code><span>{plural(file.lines, 'line')}</span></div>
    <DetailGroup title="Exports" count={file.symbols.length}>{file.symbols.length ? <ul className="symbols">{file.symbols.map((symbol) => <li key={`${symbol.name}:${symbol.line}`}><code>{symbol.name}</code><span>{symbol.kind}</span><span>line {symbol.line}</span></li>)}</ul> : <p className="detail-empty">No named exports detected.</p>}</DetailGroup>
    <DetailGroup title="Used by" count={consumers.length} tone="in">{connections(consumers, 'No local file imports this module.')}</DetailGroup>
    <DetailGroup title="Imports" count={file.dependencies.length} tone="out">{connections(file.dependencies, 'No relative imports found.')}</DetailGroup>
  </>
}

function DetailGroup({ title, count, tone, children }: { title: string; count: number; tone?: 'in' | 'out'; children: ReactNode }) { return <section className="detail-group"><h3>{tone && <i className={`key key-${tone}`} />}{title}<span>{count}</span></h3>{children}</section> }

export function TestsView({ repo, selected, onSelect, onView }: ViewProps) {
  const pick = (path: string) => { onSelect(path); reveal('tests-source') }
  const testFiles = repo.files.filter((file) => repo.tests.includes(file.path))
  const pairFor = (path: string) => { const base = path.replace(/\.(test|spec)\.[^.]+$/i, '').replace(/__tests__\//, '').replace(/\.[jt]sx?$/, ''); return repo.files.find((file) => file.path.replace(/\.[^./]+$/, '') === base && !repo.tests.includes(file.path)) }
  return <div className="grid grid-detail"><div className="stack">
    <section className="panel" aria-label="Test files"><PanelHeader title="Test files" meta={String(testFiles.length)} />
      {testFiles.length ? <div className="rows">{testFiles.map((file) => { const pair = pairFor(file.path); return <button className="row" key={file.path} aria-current={file.path === selected?.path || undefined} onClick={() => pick(file.path)}><TestTube2 className="file-icon" size={16} aria-hidden="true" /><FileLabel path={file.path} />{pair && <span className="row-meta">next to {fileName(pair.path)}</span>}</button> })}</div> : <EmptyState icon={<TestTube2 size={20} />} title="No test files found" text="RepoAtlas looks for .test. and .spec. files, and __tests__ folders. Tests kept elsewhere won’t show up." />}
    </section>
    <section className="panel" aria-label="Package scripts"><PanelHeader title="Package scripts" meta={String(repo.scripts.length)} />
      {repo.scripts.length ? <><dl className="scripts">{repo.scripts.map((script) => <div key={script.name}><dt>{script.name}</dt><dd><code>{script.command}</code></dd></div>)}</dl><p className="panel-note">Read from package.json. RepoAtlas never runs these commands or your tests.</p></> : <EmptyState icon={<Command size={20} />} title="No scripts found" text="Scripts from package.json appear here." />}
    </section></div>
    <SourcePanel file={selected} id="tests-source" action={<OpenInMap onView={onView} />} />
  </div>
}
