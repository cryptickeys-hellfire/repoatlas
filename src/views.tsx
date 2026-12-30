import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from 'react'
import { ArrowRight, ChevronDown } from 'lucide-react'
import type { RepoFile, RepoModel } from './analyzer'
import { fileName, folderName, furthestFrom, importCycles, plural, tracePath, unimportedFiles } from './graph'
import { DependencyMap } from './components/DependencyMap'
import { SourcePanel } from './components/SourcePreview'
import { EmptyState, FileLabel, FileRow, PanelHeader } from './components/ui'

export type View = 'overview' | 'routes' | 'modules' | 'tests' | 'checks'
type ViewProps = { repo: RepoModel; selected?: RepoFile; line?: number; onSelect: (path: string) => void; onView: (view: View) => void; onJump: (path: string, line?: number) => void }

/** Brings a panel into view when it sits outside the window, as details do on small screens. */
export function reveal(id: string, always = false) {
  requestAnimationFrame(() => {
    const element = document.getElementById(id)
    if (!element) return
    const { top } = element.getBoundingClientRect()
    if (!always && top >= 0 && top < window.innerHeight * 0.75) return
    element.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    element.focus({ preventScroll: true })
  })
}

export function Overview({ repo, selected, line, onSelect, onView }: ViewProps) {
  const listRef = useRef<HTMLDivElement>(null)
  // Files can be picked from the map or the trace, so keep the list's highlight in view without moving the page.
  useEffect(() => {
    const list = listRef.current, row = list?.querySelector<HTMLElement>('[aria-current]')
    if (!list || !row) return
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top
    if (offset < 0 || offset + row.offsetHeight > list.clientHeight) list.scrollTop += offset - (list.clientHeight - row.offsetHeight) / 2
  }, [selected?.path])
  const starts = repo.routes.length ? null : repo.entrypoints
  return <div className="stack">
    <div className="grid grid-map">
      {selected && <DependencyMap repo={repo} selected={selected} onSelect={onSelect} onShowModule={() => onView('modules')} onShowSource={() => reveal('overview-source', true)} />}
      <section className="panel files-panel" aria-label="Files"><PanelHeader title="Files" meta={String(repo.files.length)} /><div className="rows rows-scroll" ref={listRef}>{repo.files.map((file) => <FileRow key={file.path} file={file} selected={file.path === selected?.path} onSelect={onSelect} meta={file.role} />)}</div></section>
    </div>
    <TracePanel repo={repo} selected={selected} onSelect={onSelect} />
    <div className="grid grid-source">
      <SourcePanel file={selected} line={line} id="overview-source" />
      <section className="panel" aria-label={starts ? 'Entry points' : 'Routes'}><PanelHeader title={starts ? 'Entry points' : 'Routes'} meta={String(starts ? starts.length : repo.routes.length)} action={repo.routes.length > 0 && <button className="link-button" onClick={() => onView('routes')}>View all</button>} />
        {repo.routes.length ? <div className="rows">{repo.routes.slice(0, 7).map((route) => <button className="row" key={`${route.path}|${route.file}|${route.kind}`} aria-current={route.file === selected?.path || undefined} onClick={() => onSelect(route.file)}><span className="file-label"><strong>{route.path}</strong><small>{route.file}</small></span><span className="row-meta">{route.kind}</span></button>)}</div> : starts?.length ? <div className="rows">{starts.map((path) => <button key={path} className="row" aria-current={path === selected?.path || undefined} onClick={() => onSelect(path)}><FileLabel path={path} /></button>)}</div> : <EmptyState title="No routes or entry points found" text="RepoAtlas recognises common framework routes, and files named app, index, main, server, or cli." />}
      </section>
    </div>
  </div>
}

const traceLength = (repo: RepoModel, start: string) => tracePath(repo, start, furthestFrom(repo, start)).length

function TracePanel({ repo, selected, onSelect }: Pick<ViewProps, 'repo' | 'selected' | 'onSelect'>) {
  // Several routes can share one file, and the trace starts from files, so list each file once.
  const starts = useMemo(() => {
    const byFile = new Map<string, string[]>()
    for (const route of repo.routes) byFile.set(route.file, [...(byFile.get(route.file) ?? []), route.path])
    return [...byFile].map(([file, paths]) => ({ file, label: `${[...new Set(paths)].join(', ')} (${file})` }))
  }, [repo])
  const [start, setStart] = useState(() => [...repo.entrypoints, ...repo.routes.map((route) => route.file)].sort((a, b) => traceLength(repo, b) - traceLength(repo, a))[0] ?? selected?.path ?? '')
  const [end, setEnd] = useState(() => furthestFrom(repo, start))
  const path = useMemo(() => tracePath(repo, start, end), [repo, start, end])
  const stepsRef = useRef<HTMLOListElement>(null)
  // The route is drawn stop by stop once it can be seen.
  useLayoutEffect(() => {
    const steps = stepsRef.current
    if (!steps) return
    const draw = () => steps.setAttribute('data-draw', '')
    if (steps.getBoundingClientRect().top < window.innerHeight) { draw(); return }
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { observer.disconnect(); draw() } })
    observer.observe(steps)
    return () => observer.disconnect()
  }, [path])
  const startOptions = useMemo(() => {
    const listed = new Set([...starts.map((item) => item.file), ...repo.entrypoints])
    const entries = repo.entrypoints.filter((path) => !starts.some((item) => item.file === path))
    return <>{entries.length > 0 && <optgroup label="Entry points">{entries.map((path) => <option key={path}>{path}</option>)}</optgroup>}{starts.length > 0 && <optgroup label="Routes">{starts.map((item) => <option value={item.file} key={item.file}>{item.label}</option>)}</optgroup>}<optgroup label={listed.size ? 'Other files' : 'Files'}>{repo.files.filter((file) => !listed.has(file.path)).map((file) => <option key={file.path}>{file.path}</option>)}</optgroup></>
  }, [repo, starts])
  const endOptions = useMemo(() => repo.files.map((file) => <option key={file.path}>{file.path}</option>), [repo])
  return <section className="panel trace-panel" aria-label="Import trace">
    <PanelHeader title="Trace an import path" />
    <div className="trace-controls">
      <label><span>Start from</span><span className="select"><select value={start} onChange={(event) => setStart(event.target.value)}>{startOptions}</select><ChevronDown size={16} aria-hidden="true" /></span></label>
      <label><span>Follow to</span><span className="select"><select value={end} onChange={(event) => setEnd(event.target.value)}>{endOptions}</select><ChevronDown size={16} aria-hidden="true" /></span></label>
      <p className="trace-count" role="status">{path.length ? <><strong>{path.length - 1}</strong> {path.length === 2 ? 'hop' : 'hops'}, shortest path</> : 'No path found'}</p>
    </div>
    {path.length ? <ol className="trace-steps" ref={stepsRef} key={path.join()} style={{ '--pace': `${Math.min(0.14, 1.1 / path.length)}s` } as CSSProperties}>{path.map((step, index) => <li key={step} style={{ '--step': index } as CSSProperties}>
      <button className="trace-step" title={step} aria-current={step === selected?.path || undefined} onClick={() => onSelect(step)}><span className="file-label"><strong>{fileName(step)}</strong><small>{folderName(step)}</small></span></button>
    </li>)}</ol> : <EmptyState title="These files aren’t connected" text="No chain of imports leads from the first file to the second. Try another destination, or swap them." action={<button className="button" onClick={() => { setStart(end); setEnd(start) }}>Swap files</button>} />}
  </section>
}

function OpenInMap({ onView }: { onView: (view: View) => void }) { return <button className="link-button" onClick={() => onView('overview')}>Show in map</button> }

export function RoutesView({ repo, selected, onSelect, onView }: ViewProps) {
  const pick = (path: string) => { onSelect(path); reveal('routes-source') }
  return <div className="grid grid-detail"><div className="stack">
    <section className="panel" aria-label="Detected routes"><PanelHeader title="Detected routes" meta={String(repo.routes.length)} />
      {repo.routes.length ? <div className="rows">{repo.routes.map((route) => <button className="row route-row" key={`${route.path}|${route.file}|${route.kind}`} aria-current={route.file === selected?.path || undefined} onClick={() => pick(route.file)}><strong className="route-path">{route.path}</strong><code>{route.file}</code><span className="row-meta">{route.kind}</span></button>)}</div> : <EmptyState title="No routes found" text="RepoAtlas recognises route files in Next.js, Nuxt, SvelteKit, and Astro, routes declared for React Router, Vue Router, Angular, and TanStack Router, and Express-style handlers." action={<button className="button" onClick={() => onView('modules')}>Browse modules</button>} />}
    </section>
    <section className="panel" aria-label="Entry points"><PanelHeader title="Likely entry points" meta={String(repo.entrypoints.length)} />
      {repo.entrypoints.length ? <div className="rows">{repo.entrypoints.map((path) => <button key={path} className="row" aria-current={path === selected?.path || undefined} onClick={() => pick(path)}><FileLabel path={path} /></button>)}</div> : <EmptyState title="No entry points found" text="RepoAtlas looks for files named app, index, main, server, or cli, and files started by package.json or an HTML page." />}
    </section></div>
    <SourcePanel file={selected} id="routes-source" action={<OpenInMap onView={onView} />} />
  </div>
}

const GROUPS: [role: string, label: string][] = [['Route', 'Routes'], ['Page', 'HTML pages'], ['Component', 'Components'], ['Hook', 'Hooks'], ['Service', 'Services'], ['Types', 'Types'], ['Test', 'Tests'], ['Config', 'Config'], ['Docs', 'Docs'], ['Styles', 'Styles'], ['Module', 'Other code'], ['Media', 'Images and media'], ['Other', 'Other files']]

export function ModulesView({ repo, selected, onSelect, onView, onJump }: ViewProps) {
  const pick = useCallback((path: string) => { onSelect(path); reveal('module-detail') }, [onSelect])
  return <div className="grid grid-detail">
    <section className="panel" aria-label="Repository files"><PanelHeader title="Files by role" meta={String(repo.files.length)} />
      <div className="module-groups">{GROUPS.map(([role, label]) => { const files = repo.files.filter((file) => file.role === role); if (!files.length) return null; return <details open key={role}><summary><ChevronDown size={16} aria-hidden="true" />{label}<span>{files.length}</span></summary><div className="rows">{files.map((file) => <FileRow key={file.path} file={file} selected={file.path === selected?.path} onSelect={pick} meta={file.dependencies.length ? plural(file.dependencies.length, 'import') : ''} />)}</div></details> })}</div>
    </section>
    <section className="panel module-detail" id="module-detail" tabIndex={-1} aria-label="Selected module">{selected ? <ModuleDetail file={selected} repo={repo} onSelect={onSelect} onView={onView} onJump={onJump} /> : <EmptyState title="No module selected" text="Pick a file to see its exports and connections." />}</section>
  </div>
}

function ModuleDetail({ file, repo, onSelect, onView, onJump }: { file: RepoFile } & Omit<ViewProps, 'selected' | 'line'>) {
  const consumers = repo.edges.filter((edge) => edge.to === file.path).map((edge) => edge.from)
  const connections = (paths: string[], empty: string) => paths.length ? <div className="rows">{paths.map((path) => <button className="row" key={path} title={path} onClick={() => onSelect(path)}><FileLabel path={path} /></button>)}</div> : <p className="detail-empty">{empty}</p>
  return <>
    <PanelHeader title={fileName(file.path)} meta={file.role} action={<OpenInMap onView={onView} />} />
    <div className="source-path"><code>{file.path}</code>{!file.note && <span>{plural(file.lines, 'line')}</span>}</div>
    <DetailGroup title="Exports" count={file.symbols.length}>{file.symbols.length ? <ul className="symbols">{file.symbols.map((symbol) => <li key={`${symbol.name}:${symbol.line}`}><code>{symbol.name}</code><span>{symbol.kind}</span><button className="link-button" onClick={() => onJump(file.path, symbol.line)} aria-label={`Show ${symbol.name} in the source, line ${symbol.line}`}>line {symbol.line}</button></li>)}</ul> : <p className="detail-empty">No named exports detected.</p>}</DetailGroup>
    <DetailGroup title="Used by" count={consumers.length} tone="in">{connections(consumers, 'No local file imports this module.')}</DetailGroup>
    <DetailGroup title="Imports" count={file.dependencies.length} tone="out">{connections(file.dependencies, 'No local imports found.')}</DetailGroup>
    {file.unresolved.length > 0 && <DetailGroup title="Not found" count={file.unresolved.length}><ul className="symbols">{file.unresolved.map((item) => <li key={item} className="unresolved"><code>{item}</code></li>)}</ul><p className="detail-empty">These look local but match no mapped file.</p></DetailGroup>}
  </>
}

function DetailGroup({ title, count, tone, children }: { title: string; count: number; tone?: 'in' | 'out'; children: ReactNode }) { return <section className="detail-group"><h3>{tone && <i className={`key key-${tone}`} />}{title}<span>{count}</span></h3>{children}</section> }

export function TestsView({ repo, selected, onSelect, onView }: ViewProps) {
  const pick = (path: string) => { onSelect(path); reveal('tests-source') }
  const testFiles = repo.files.filter((file) => repo.tests.includes(file.path))
  const pairFor = (path: string) => { const base = path.replace(/\.(test|spec)\.[^.]+$/i, '').replace(/(_test|_spec|Tests?)(\.\w+)$/, '').replace(/(^|\/)test_([^/]+)\.py$/, '$1$2').replace(/__tests__\//, '').replace(/\.[jt]sx?$/, ''); return repo.files.find((file) => file.path.replace(/\.[^./]+$/, '') === base && !repo.tests.includes(file.path)) }
  return <div className="grid grid-detail"><div className="stack">
    <section className="panel" aria-label="Test files"><PanelHeader title="Test files" meta={String(testFiles.length)} />
      {testFiles.length ? <div className="rows">{testFiles.map((file) => { const pair = pairFor(file.path); return <button className="row" key={file.path} aria-current={file.path === selected?.path || undefined} onClick={() => pick(file.path)}><FileLabel path={file.path} />{pair && <span className="row-meta">next to {fileName(pair.path)}</span>}</button> })}</div> : <EmptyState title="No test files found" text="RepoAtlas looks for the usual test file names in each language, and code in test folders." />}
    </section>
    <section className="panel" aria-label="Package scripts"><PanelHeader title="Package scripts" meta={String(repo.scripts.length)} />
      {repo.scripts.length ? <><dl className="scripts">{repo.scripts.map((script) => <div key={script.name}><dt>{script.name}</dt><dd><code>{script.command}</code></dd></div>)}</dl><p className="panel-note">Read from package.json. RepoAtlas never runs these commands or your tests.</p></> : <EmptyState title="No scripts found" text="Scripts from package.json appear here." />}
    </section></div>
    <SourcePanel file={selected} id="tests-source" action={<OpenInMap onView={onView} />} />
  </div>
}

export function ChecksView({ repo, selected, onSelect, onView }: ViewProps) {
  const cycles = useMemo(() => importCycles(repo), [repo])
  const unused = useMemo(() => unimportedFiles(repo), [repo])
  const broken = repo.files.filter((file) => file.unresolved.length)
  const pick = (path: string) => { onSelect(path); reveal('checks-source') }
  const chip = (path: string) => <button className="chip" title={path} aria-current={path === selected?.path || undefined} onClick={() => pick(path)}>{fileName(path)}</button>
  const clear = (title: string, text: string) => <EmptyState title={title} text={text} />
  return <div className="grid grid-detail"><div className="stack">
    <section className="panel" aria-label="Import cycles"><PanelHeader title="Import cycles" meta={String(cycles.length)} />
      {cycles.length ? <><p className="panel-intro">These files import each other in a loop, which can cause load-order bugs. Languages where loops are harmless, such as Rust and Java, are left out.</p><ul className="checks">{cycles.slice(0, 50).map((cycle) => <li key={cycle.loop.join()}>{cycle.loop.map((path) => <span key={path} className="cycle-step">{chip(path)}<ArrowRight size={14} aria-hidden="true" /></span>)}<span className="row-meta">back to {fileName(cycle.loop[0])}</span>{cycle.files > cycle.loop.length && <p>{plural(cycle.files, 'file')} are tangled together here. This is one loop through them.</p>}</li>)}</ul></> : clear('No import cycles', 'No group of mapped files imports itself in a loop.')}
    </section>
    <section className="panel" aria-label="Broken imports"><PanelHeader title="Imports not found" meta={String(broken.reduce((total, file) => total + file.unresolved.length, 0))} />
      {broken.length ? <><p className="panel-intro">These look local but match no mapped file. The file may be missing, generated, or reached through an alias RepoAtlas can’t read.</p><ul className="checks">{broken.slice(0, 100).map((file) => <li key={file.path}>{chip(file.path)}<ArrowRight size={14} aria-hidden="true" />{file.unresolved.map((item) => <code key={item}>{item}</code>)}</li>)}</ul></> : clear('Every local import was found', 'All imports that look local match a mapped file.')}
    </section>
    <section className="panel" aria-label="Files nothing imports"><PanelHeader title="Not imported anywhere" meta={String(unused.length)} />
      {unused.length ? <><p className="panel-intro">These may be unused, or loaded in a way that source text doesn’t show. Files named in package.json, config files, HTML pages, and framework folders are already left out. Check before deleting.</p><div className="rows">{unused.slice(0, 200).map((path) => <button key={path} className="row" aria-current={path === selected?.path || undefined} onClick={() => pick(path)}><FileLabel path={path} /></button>)}</div></> : clear('Everything is connected', 'Each code file is imported, or is a known entry point, route, test, or config file.')}
    </section></div>
    <SourcePanel file={selected} id="checks-source" action={<OpenInMap onView={onView} />} />
  </div>
}
