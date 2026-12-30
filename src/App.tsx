import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { AnimatePresence, motion, MotionConfig, useReducedMotion } from 'motion/react'
import '@fontsource-variable/space-grotesk'
import '@fontsource-variable/jetbrains-mono'
import { Download, FileArchive, FolderOpen, GitBranch, Layers3, LockKeyhole, Map as MapIcon, Route, Search, Stethoscope, TestTube2, Undo2, X } from 'lucide-react'
import { analyzeRepository, isMappable, rootManifest, type RepoModel } from './analyzer'
import { demoRepository } from './demo'
import { fileName, importCycles, mostConnected, plural, startingFile, unimportedFiles } from './graph'
import Aurora from './components/Aurora'
import SearchDialog from './components/SearchDialog'
import { ChecksView, ModulesView, Overview, RoutesView, TestsView, type View } from './views'

const MAX_BYTES = 30 * 1024 * 1024
const MAX_ZIP_BYTES = 100 * 1024 * 1024
const MAX_FILES = 1500
const isMac = /mac|iphone|ipad/i.test(navigator.platform)
const VIEWS: { id: View; label: string; short: string; icon: typeof Route }[] = [
  { id: 'overview', label: 'Overview', short: 'Overview', icon: MapIcon },
  { id: 'routes', label: 'Routes & entry points', short: 'Routes', icon: Route },
  { id: 'modules', label: 'Modules', short: 'Modules', icon: Layers3 },
  { id: 'tests', label: 'Tests & scripts', short: 'Tests', icon: TestTube2 },
  { id: 'checks', label: 'Checks', short: 'Checks', icon: Stethoscope },
]

async function readZip(file: File) {
  if (file.size > MAX_ZIP_BYTES) throw new Error('That ZIP is larger than 100 MB. Choose a smaller source archive.')
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(file).catch(() => { throw new Error('That file couldn’t be read as a ZIP. Export the project again and retry.') })
  const items = Object.values(zip.files).filter((item) => !item.dir && isMappable(item.name))
  if (items.length > MAX_FILES) throw new Error(`This archive has ${items.length.toLocaleString()} source files, and the limit is 1,500. Try one package or folder from it.`)
  const expandedBytes = items.reduce((total, item) => total + ((item as typeof item & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0)
  if (expandedBytes > MAX_BYTES) throw new Error('This archive has more than 30 MB of source. Try one package or folder from it.')
  const entries = await Promise.all(items.map(async (item) => ({ path: item.name, content: await item.async('string') })))
  return entries.filter((entry) => entry.content.length <= 600_000)
}

async function readFolder(files: File[]) {
  const candidates = files.filter((file) => isMappable(file.webkitRelativePath || file.name) && file.size <= 600_000)
  if (candidates.length > MAX_FILES) throw new Error(`This folder has ${candidates.length.toLocaleString()} source files, and the limit is 1,500. Try opening one package or subfolder.`)
  if (candidates.reduce((total, file) => total + file.size, 0) > MAX_BYTES) throw new Error('This folder has more than 30 MB of source. Try opening one package or subfolder.')
  return Promise.all(candidates.map(async (file) => ({ path: file.webkitRelativePath || file.name, content: await file.text() })))
}

const viewFromUrl = (): View => VIEWS.find((item) => `#${item.id}` === window.location.hash)?.id ?? 'overview'

export default function App() {
  const reduceMotion = Boolean(useReducedMotion())
  const [repo, setRepo] = useState<RepoModel>(demoRepository)
  const [view, setView] = useState<View>(viewFromUrl)
  const [selectedPath, setSelectedPath] = useState(() => startingFile(demoRepository))
  const [searchOpen, setSearchOpen] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const folderRef = useRef<HTMLInputElement>(null)
  const zipRef = useRef<HTMLInputElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const hubs = useMemo(() => mostConnected(repo, 5), [repo])
  const issues = useMemo(() => importCycles(repo).length + unimportedFiles(repo).length + repo.files.reduce((total, file) => total + file.unresolved.length, 0), [repo])
  const unresolved = useMemo(() => repo.files.reduce((total, file) => total + file.unresolved.length, 0), [repo])
  const selected = repo.files.find((file) => file.path === selectedPath) ?? repo.files[0]

  useEffect(() => {
    function shortcut(event: KeyboardEvent) { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openSearch() } }
    // The view lives in the URL hash, so Back and Forward move between views.
    function navigate() { if (!window.location.hash || VIEWS.some((item) => `#${item.id}` === window.location.hash)) setView(viewFromUrl()) }
    window.addEventListener('keydown', shortcut)
    window.addEventListener('popstate', navigate)
    return () => { window.removeEventListener('keydown', shortcut); window.removeEventListener('popstate', navigate) }
  }, [])

  function openSearch() { if (!shellRef.current?.inert) returnFocus.current = document.activeElement as HTMLElement | null; setSearchOpen(true) }
  function closeSearch() { setSearchOpen(false); requestAnimationFrame(() => returnFocus.current?.focus()) }
  function show(next: View) { if (next !== viewFromUrl()) window.history.pushState(null, '', `#${next}`); setView(next); window.scrollTo({ top: 0 }) }
  function openRepository(next: RepoModel) { setRepo(next); setSelectedPath(startingFile(next)); show('overview') }
  function openSample() { openRepository(demoRepository); setNotice({ text: 'Opened the sample workspace.' }) }

  async function loadFiles(files: File[], origin: 'zip' | 'folder') {
    if (busy) return
    setBusy(true); setNotice(null)
    try {
      const entries = origin === 'zip' ? await readZip(files[0]) : await readFolder(files)
      if (!entries.length) throw new Error('No readable project files found. Choose a source folder or ZIP archive.')
      const allPaths = entries.map((entry) => entry.path.replace(/\\/g, '/').split('/'))
      const commonRoot = allPaths.every((path) => path.length > 1 && path[0] === allPaths[0][0]) ? allPaths[0][0] : ''
      const normalized = entries.map((entry) => ({ ...entry, path: commonRoot ? entry.path.replace(/\\/g, '/').slice(commonRoot.length + 1) : entry.path }))
      const manifest = rootManifest(normalized)
      let declaredName: unknown
      try { declaredName = manifest ? JSON.parse(manifest.content).name : '' } catch { /* malformed manifests are still explorable */ }
      const name = (typeof declaredName === 'string' && declaredName) || commonRoot || 'Local repository'
      const next = analyzeRepository(normalized, name, 'local')
      if (!next.files.length) throw new Error('No supported source files found. RepoAtlas maps JavaScript and TypeScript repositories.')
      openRepository(next)
      setNotice({ text: `Mapped ${plural(next.files.length, 'file')} from ${name}. Nothing left this browser.` })
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Could not open that repository. Try a smaller ZIP or source folder.', error: true })
    } finally { setBusy(false) }
  }

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
  function onDrop(event: DragEvent) {
    if (!hasFiles(event)) return
    event.preventDefault(); setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file?.name.toLowerCase().endsWith('.zip')) void loadFiles([file], 'zip')
    else setNotice({ text: 'Only ZIP archives can be dropped here. To open a folder, use Open project.', error: true })
  }

  function exportReport() {
    const section = (title: string, rows: string[]) => rows.length ? [`## ${title}`, ...rows, ''] : []
    const lines = [
      `# ${repo.name} — RepoAtlas map`, '', `Analyzed ${new Date(repo.analyzedAt).toLocaleString()}`, '',
      `- ${plural(repo.files.length, 'file')}`, `- ${plural(repo.edges.length, 'internal import')}`, `- ${plural(repo.routes.length, 'route')}`, `- ${plural(repo.tests.length, 'test file')}`, `- ${plural(unresolved, 'unresolved import')}`, '',
      ...section('Entry points', repo.entrypoints.map((path) => `- \`${path}\``)),
      ...section('Routes', repo.routes.map((route) => `- \`${route.path}\` — \`${route.file}\` (${route.kind})`)),
      ...section('Most connected files', hubs.map((hub) => `- \`${hub.path}\` — used by ${hub.usedBy}, imports ${hub.imports}`)),
      ...section('Project scripts', repo.scripts.map((script) => `- \`${script.name}\`: \`${script.command}\``)),
      ...section('Import cycles', importCycles(repo).map((cycle) => `- ${[...cycle.loop, cycle.loop[0]].map((path) => `\`${path}\``).join(' → ')}${cycle.files > cycle.loop.length ? ` (${cycle.files} files tangled)` : ''}`)),
      ...section('Not imported anywhere', unimportedFiles(repo).map((path) => `- \`${path}\``)),
      ...section('Unresolved imports', repo.files.filter((file) => file.unresolved.length).map((file) => `- \`${file.path}\`: ${file.unresolved.map((item) => `\`${item}\``).join(', ')}`)),
      ...section('File map', repo.files.map((file) => `- \`${file.path}\` — ${file.role}${file.dependencies.length ? ` → ${file.dependencies.map((dep) => `\`${dep}\``).join(', ')}` : ''}`)),
      '> Generated locally by RepoAtlas from source text. Bundler-only aliases and runtime behavior are not covered.',
    ]
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown' }))
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = `${repo.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-repoatlas.md`; anchor.click(); URL.revokeObjectURL(url)
    setNotice({ text: `Exported ${anchor.download}.` })
  }

  const counts: Record<View, number | undefined> = { overview: undefined, routes: repo.routes.length + repo.entrypoints.length, modules: repo.files.length, tests: repo.tests.length, checks: issues }
  const viewProps = { repo, selected, onSelect: setSelectedPath, onView: show }
  const current = VIEWS.find((item) => item.id === view)!

  return <MotionConfig reducedMotion="user">
    <input ref={folderRef} hidden type="file" multiple {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void loadFiles(files, 'folder') }} />
    <input ref={zipRef} hidden type="file" accept=".zip,application/zip" onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void loadFiles(files, 'zip') }} />
    <div className="app-shell" ref={shellRef} inert={searchOpen} onDrop={onDrop} onDragOver={(event) => { if (hasFiles(event)) { event.preventDefault(); setDragging(true) } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}>
      <a className="skip-link" href="#content">Skip to content</a>
      <header className="topbar">
        <div className="wordmark"><span className="brand-mark" aria-hidden="true"><GitBranch size={16} strokeWidth={2.5} /></span>RepoAtlas</div>
        <button className="search-trigger" onClick={openSearch} aria-label="Search files and symbols"><Search size={16} aria-hidden="true" /><span>Search files and symbols</span><kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd></button>
        <div className="top-actions">
          <button className="button button-quiet" onClick={exportReport} title="Export map as Markdown"><Download size={16} aria-hidden="true" /><span>Export map</span></button>
          <button className="button top-import" onClick={() => zipRef.current?.click()} disabled={busy} title="Import a ZIP archive"><FileArchive size={16} aria-hidden="true" /><span>Import ZIP</span></button>
          <button className="button button-primary top-import" onClick={() => folderRef.current?.click()} disabled={busy} title="Open a local folder"><FolderOpen size={16} aria-hidden="true" /><span>Open project</span></button>
        </div>
      </header>

      <aside className="sidebar">
        <nav className="side-nav" aria-label="Views">{VIEWS.map(({ id, label, short, icon: Icon }) => <button key={id} className="nav-item" aria-label={label} aria-current={view === id ? 'page' : undefined} onClick={() => show(id)}>{view === id && <motion.span layoutId="nav-active" className="nav-active" transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }} />}<Icon size={18} aria-hidden="true" /><span className="nav-long">{label}</span><span className="nav-short">{short}</span>{counts[id] !== undefined && <small>{counts[id]}</small>}</button>)}</nav>
        {hubs.length > 0 && <div className="side-files"><h2>Most connected</h2>{hubs.map((hub) => <button key={hub.path} title={`${hub.path}: used by ${hub.usedBy}, imports ${hub.imports}`} className="side-file" aria-current={hub.path === selected?.path || undefined} onClick={() => setSelectedPath(hub.path)}><span>{fileName(hub.path)}</span><small>{hub.usedBy + hub.imports}</small></button>)}</div>}
        <p className="privacy"><LockKeyhole size={16} aria-hidden="true" /><span>Files are read in this browser and never uploaded.</span></p>
      </aside>

      <main className="content" id="content" tabIndex={-1}>
        <div className="page-heading">
          <div className="aurora-layer" aria-hidden="true"><Aurora colorStops={['#b7e07a', '#5fa58f', '#7dbfd6']} amplitude={0.4} blend={0.7} speed={0.2} height={0.5} scale={1.1} glow={0.25} brightness={0.5} layers={1} opacity={0.5} dpr={1} mouseInteraction={false} paused={reduceMotion} /></div>
          <div className="heading-copy"><h1>{view === 'overview' ? repo.name : current.label}</h1><p>{subtitleFor(view, repo)}</p></div>
          {repo.source === 'local' && <button className="button" onClick={openSample}><Undo2 size={16} aria-hidden="true" />Back to sample</button>}
          {view === 'overview' && <dl className="stats">
            <Stat label="Files" value={repo.files.length} /><Stat label="Internal imports" value={repo.edges.length} /><Stat label="Routes" value={repo.routes.length} /><Stat label="Exports" value={repo.files.reduce((total, file) => total + file.symbols.length, 0)} /><Stat label="Test files" value={repo.tests.length} />
          </dl>}
          {view === 'overview' && <div className="heading-import"><button className="button button-primary" onClick={() => zipRef.current?.click()} disabled={busy}><FileArchive size={16} aria-hidden="true" />Import ZIP</button><button className="button" onClick={() => folderRef.current?.click()} disabled={busy}><FolderOpen size={16} aria-hidden="true" />Open project</button></div>}
        </div>
        <div aria-live="polite">
          <AnimatePresence initial={false}>
            {busy && <Feedback key="busy"><span className="spinner" />Reading files and mapping imports</Feedback>}
            {notice && <Feedback key="notice" error={notice.error}><span>{notice.text}</span><button className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss message"><X size={16} /></button></Feedback>}
          </AnimatePresence>
        </div>
        {/* Enter-only on purpose: new content never waits for old content to animate out. */}
        <motion.div key={`${view}:${repo.analyzedAt}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18, ease: 'easeOut' }}>
          {view === 'overview' && <Overview {...viewProps} />}
          {view === 'routes' && <RoutesView {...viewProps} />}
          {view === 'modules' && <ModulesView {...viewProps} />}
          {view === 'tests' && <TestsView {...viewProps} />}
          {view === 'checks' && <ChecksView {...viewProps} />}
        </motion.div>
        <p className="page-footer">{unresolved > 0 && <>{plural(unresolved, 'local import')} couldn’t be matched to a file{view === 'checks' ? '' : ' (see Checks)'}. </>}Built by reading source text, not running it, so treat this map as a starting point.</p>
      </main>
      {dragging && <div className="drop-overlay"><FileArchive size={28} aria-hidden="true" /><strong>Drop a ZIP to map it</strong></div>}
    </div>
    <AnimatePresence>{searchOpen && <SearchDialog files={repo.files} onClose={closeSearch} onOpen={(path) => { setSelectedPath(path); show('overview'); closeSearch() }} />}</AnimatePresence>
  </MotionConfig>
}

function subtitleFor(view: View, repo: RepoModel) {
  if (view === 'overview') return repo.source === 'demo' ? 'Sample workspace. Open your own project to map it.' : 'Local project'
  return { routes: `Where ${repo.name} starts, and the file behind each route.`, modules: `Every mapped file in ${repo.name}, with what it exports and connects to.`, tests: `Test files and package commands in ${repo.name}.`, checks: `Loops, broken imports, and loose files in ${repo.name}.` }[view]
}

function Stat({ label, value }: { label: string; value: number }) { return <div><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div> }
function Feedback({ error, children }: { error?: boolean; children: ReactNode }) { return <motion.div className={`notice ${error ? 'notice-error' : ''}`} role={error ? 'alert' : undefined} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>{children}</motion.div> }
