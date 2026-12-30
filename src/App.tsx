import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { AnimatePresence, motion, MotionConfig } from 'motion/react'
import '@fontsource-variable/overpass'
import '@fontsource-variable/overpass-mono'
import { Download, FileArchive, FolderGit2, FolderOpen, Layers3, Map as MapIcon, Route, Search, Stethoscope, TestTube2, X } from 'lucide-react'
import { analyzeRepository, type RepoModel } from './analyzer'
import { demoRepository } from './demo'
import { fileName, importCycles, mostConnected, plural, startingFile, unimportedFiles } from './graph'
import { directoryPicker, MAX_FILES, readDirectory, readDroppedFolder, readFileList, readGitHub, readZip, type Project } from './importer'
import { forgetProject, rememberSelection, saveProject, savedSelection, type SavedProject } from './storage'
import { playEntrance } from './entrance'
import { unlinkedLanguages } from './languages'
import GitHubDialog from './components/GitHubDialog'
import SearchDialog from './components/SearchDialog'
import { Drawing } from './components/ui'
import { ChecksView, ModulesView, Overview, reveal, RoutesView, TestsView, type View } from './views'

const isMac = /mac|iphone|ipad/i.test(navigator.platform)
const VIEWS: { id: View; label: string; short: string; icon: typeof Route }[] = [
  { id: 'overview', label: 'Overview', short: 'Overview', icon: MapIcon },
  { id: 'routes', label: 'Routes & entry points', short: 'Routes', icon: Route },
  { id: 'modules', label: 'Modules', short: 'Modules', icon: Layers3 },
  { id: 'tests', label: 'Tests & scripts', short: 'Tests', icon: TestTube2 },
  { id: 'checks', label: 'Checks', short: 'Checks', icon: Stethoscope },
]

const viewFromUrl = (): View => VIEWS.find((item) => `#${item.id}` === window.location.hash)?.id ?? 'overview'

export default function App({ saved }: { saved?: SavedProject }) {
  const [repo, setRepo] = useState<RepoModel>(() => saved ? analyzeRepository(saved.files, saved.name, 'local') : demoRepository)
  const [directory, setDirectory] = useState(saved?.directory)
  const [view, setView] = useState<View>(viewFromUrl)
  const [selectedPath, setSelectedPath] = useState(() => { const last = savedSelection(); return repo.files.some((file) => file.path === last) ? last! : startingFile(repo) })
  const [line, setLine] = useState<number>()
  const [searchOpen, setSearchOpen] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [githubOpen, setGithubOpen] = useState(false)
  const [progress, setProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const folderRef = useRef<HTMLInputElement>(null)
  const zipRef = useRef<HTMLInputElement>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const hubs = useMemo(() => mostConnected(repo, 5), [repo])
  const issues = useMemo(() => importCycles(repo).length + unimportedFiles(repo).length + repo.files.reduce((total, file) => total + file.unresolved.length, 0), [repo])
  const unresolved = useMemo(() => repo.files.reduce((total, file) => total + file.unresolved.length, 0), [repo])
  const unlinked = useMemo(() => unlinkedLanguages(repo.files.map((file) => file.path)), [repo])
  const selected = repo.files.find((file) => file.path === selectedPath) ?? repo.files[0]

  useEffect(() => {
    function shortcut(event: KeyboardEvent) { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openSearch() } }
    // The view lives in the URL hash, so Back and Forward move between views.
    function navigate() { if (!window.location.hash || VIEWS.some((item) => `#${item.id}` === window.location.hash)) setView(viewFromUrl()) }
    window.addEventListener('keydown', shortcut)
    window.addEventListener('popstate', navigate)
    return () => { window.removeEventListener('keydown', shortcut); window.removeEventListener('popstate', navigate) }
  }, [])

  useLayoutEffect(() => playEntrance(pageRef.current!), [view, repo.name])
  useEffect(() => { if (repo.source === 'local') rememberSelection(selectedPath) }, [repo, selectedPath])

  function openSearch() { if (!shellRef.current?.inert) returnFocus.current = document.activeElement as HTMLElement | null; setSearchOpen(true) }
  function closeSearch() { setSearchOpen(false); requestAnimationFrame(() => returnFocus.current?.focus()) }
  function show(next: View) { if (next !== viewFromUrl()) window.history.pushState(null, '', `#${next}`); setView(next); window.scrollTo({ top: 0 }) }
  function select(path: string) { setSelectedPath(path); setLine(undefined) }
  /** Opens a file on the overview with one of its lines in view. */
  function jump(path: string, target?: number) {
    setSelectedPath(path); setLine(target); show('overview')
    if (target) requestAnimationFrame(() => reveal('overview-source', true))
  }
  function openRepository(next: RepoModel) { setRepo(next); select(startingFile(next)); show('overview') }
  function closeProject() { setDirectory(undefined); void forgetProject(); openRepository(demoRepository); setNotice({ text: `Closed ${repo.name} and removed its copy from this browser.` }) }

  async function load(read: () => Promise<Project>, source?: FileSystemDirectoryHandle, rescan = false) {
    if (busy) return
    setBusy(true); setNotice(null)
    try {
      const project = await read()
      const next = analyzeRepository(project.files, project.name, 'local')
      if (!next.files.length) throw new Error('There are no files to map there.')
      const kept = await saveProject({ name: project.name, files: project.files, directory: source })
      setDirectory(source)
      const skipped = project.skipped ? ` Left out ${plural(project.skipped, 'document, image and data file')} to stay within ${MAX_FILES.toLocaleString()}.` : ''
      const unread = `${project.unreadable ? ` ${plural(project.unreadable, 'file')} couldn’t be read.` : ''}${project.partial ? ' GitHub only listed part of this very large repository.' : ''}`
      if (rescan) {
        const before = new Map(repo.files.map((file) => [file.path, file.content]))
        const changed = next.files.filter((file) => before.get(file.path) !== file.content).length + repo.files.filter((file) => !next.files.some((item) => item.path === file.path)).length
        setRepo(next)
        if (!next.files.some((file) => file.path === selectedPath)) select(startingFile(next))
        setNotice({ text: `${changed ? `Rescanned ${project.name}. ${plural(changed, 'file')} changed.` : `Rescanned ${project.name}. Nothing has changed.`}${skipped}${unread}` })
      } else {
        openRepository(next)
        setNotice({ text: `Mapped ${plural(next.files.length, 'file')} from ${project.name}. ${kept ? 'It stays open after a refresh.' : 'The browser had no room to keep it, so a refresh will close it.'}${skipped}${unread}` })
      }
    } catch (error) {
      setNotice({ text: error instanceof Error && error.message ? error.message : 'Could not open that project. Try a smaller ZIP or source folder.', error: true })
    } finally { setBusy(false); setProgress('') }
  }

  async function chooseFolder() {
    const picker = directoryPicker()
    // Some browsers can only ask about "uploading" the folder, which sounds worse than it is.
    if (!picker) { setNotice({ text: 'Your browser may ask to “upload” the folder. The files stay on this computer. Dropping the folder onto this page skips that question.' }); folderRef.current?.click(); return }
    let chosen: FileSystemDirectoryHandle
    try { chosen = await picker({ mode: 'read' }) } catch (error) {
      // Closing the picker is not an error. Some embedded pages block it, and the older input still works there.
      if (!(error instanceof DOMException && error.name === 'AbortError')) folderRef.current?.click()
      return
    }
    await load(() => readDirectory(chosen), chosen)
  }

  async function rescan() {
    if (!directory) return
    const handle = directory as FileSystemDirectoryHandle & { requestPermission?: (options: { mode: 'read' }) => Promise<PermissionState> }
    const state = await handle.requestPermission?.({ mode: 'read' }).catch(() => 'denied')
    if (state && state !== 'granted') { setNotice({ text: 'The browser needs permission to read that folder again. Choose Rescan and allow it, or use Open project.', error: true }); return }
    await load(() => readDirectory(directory).catch((error) => { throw error instanceof DOMException ? new Error('That folder can’t be read any more. It may have been moved or renamed, so open it again.') : error }), directory, true)
  }

  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
  function onDrop(event: DragEvent) {
    if (!hasFiles(event)) return
    event.preventDefault(); setDragging(false)
    // Dropped items can only be read during the event, so take everything needed before waiting.
    const item = event.dataTransfer.items[0] as (DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }) | undefined
    const file = event.dataTransfer.files[0]
    const entry = item?.webkitGetAsEntry?.()
    if (entry?.isDirectory) {
      const pending = item?.getAsFileSystemHandle?.().catch(() => null) ?? Promise.resolve(null)
      void pending.then((handle) => handle?.kind === 'directory' ? load(() => readDirectory(handle as FileSystemDirectoryHandle), handle as FileSystemDirectoryHandle) : load(() => readDroppedFolder(entry as FileSystemDirectoryEntry)))
    } else if (file?.name.toLowerCase().endsWith('.zip')) void load(() => readZip(file))
    else setNotice({ text: 'Drop a project folder or a ZIP archive to map it.', error: true })
  }

  function exportReport() {
    const section = (title: string, rows: string[]) => rows.length ? [`## ${title}`, ...rows, ''] : []
    const lines = [
      `# Map of ${repo.name}`, '', `Made with RepoAtlas, ${new Date(repo.analyzedAt).toLocaleString()}`, '',
      `- ${plural(repo.files.length, 'file')}`, `- ${plural(repo.edges.length, 'internal import')}`, `- ${plural(repo.routes.length, 'route')}`, `- ${plural(repo.tests.length, 'test file')}`, `- ${plural(unresolved, 'unresolved import')}`, '',
      ...section('Entry points', repo.entrypoints.map((path) => `- \`${path}\``)),
      ...section('Routes', repo.routes.map((route) => `- \`${route.path}\`: \`${route.file}\` (${route.kind})`)),
      ...section('Most connected files', hubs.map((hub) => `- \`${hub.path}\`: used by ${hub.usedBy}, imports ${hub.imports}`)),
      ...section('Project scripts', repo.scripts.map((script) => `- \`${script.name}\`: \`${script.command}\``)),
      ...section('Import cycles', importCycles(repo).map((cycle) => `- ${[...cycle.loop, cycle.loop[0]].map((path) => `\`${path}\``).join(' → ')}${cycle.files > cycle.loop.length ? ` (${cycle.files} files tangled)` : ''}`)),
      ...section('Not imported anywhere', unimportedFiles(repo).map((path) => `- \`${path}\``)),
      ...section('Unresolved imports', repo.files.filter((file) => file.unresolved.length).map((file) => `- \`${file.path}\`: ${file.unresolved.map((item) => `\`${item}\``).join(', ')}`)),
      ...section('File map', repo.files.map((file) => `- \`${file.path}\`: ${file.role}${file.dependencies.length ? ` → ${file.dependencies.map((dep) => `\`${dep}\``).join(', ')}` : ''}`)),
      '> Built from source text without running it, so some links can be missing.',
    ]
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown' }))
    const anchor = document.createElement('a')
    anchor.href = url; anchor.download = `${repo.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-repoatlas.md`; anchor.click(); URL.revokeObjectURL(url)
    setNotice({ text: `Exported ${anchor.download}.` })
  }

  // Stable, so memoised file rows are not redrawn on every selection.
  const selectFile = useCallback(select, [])
  const counts: Record<View, number | undefined> = { overview: undefined, routes: repo.routes.length + repo.entrypoints.length, modules: repo.files.length, tests: repo.tests.length, checks: issues }
  const viewProps = { repo, selected, line, onSelect: selectFile, onView: show, onJump: jump }
  const current = VIEWS.find((item) => item.id === view)!

  return <MotionConfig reducedMotion="user">
    <input ref={folderRef} hidden type="file" multiple {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void load(() => readFileList(files)) }} />
    <input ref={zipRef} hidden type="file" accept=".zip,application/zip" onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void load(() => readZip(files[0])) }} />
    <div className="app-shell" ref={shellRef} inert={searchOpen} onDrop={onDrop} onDragOver={(event) => { if (hasFiles(event)) { event.preventDefault(); setDragging(true) } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}>
      <a className="skip-link" href="#content">Skip to content</a>
      <header className="topbar">
        <div className="wordmark">{/* The symbol survey maps use for a triangulation point. */}<svg width="24" height="22" viewBox="0 0 24 22" aria-hidden="true"><path d="M12 2 22.5 20.5h-21Z" fill="#fff" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" /><circle cx="12" cy="14.4" r="2.7" fill="var(--selected)" /></svg>RepoAtlas</div>
        <button className="search-trigger" onClick={openSearch} aria-label="Search files and symbols"><Search size={16} aria-hidden="true" /><span>Search files and symbols</span><kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd></button>
        <div className="top-actions">
          <button className="button button-quiet" onClick={exportReport} title="Export map as Markdown"><Download size={16} aria-hidden="true" /><span>Export map</span></button>
          <button className="button top-import" onClick={() => zipRef.current?.click()} disabled={busy} title="Import a ZIP archive"><FileArchive size={16} aria-hidden="true" /><span>Import ZIP</span></button>
          <button className="button top-import" onClick={() => void chooseFolder()} disabled={busy} title="Open a local folder"><FolderOpen size={16} aria-hidden="true" /><span>Open project</span></button>
          <button className="button button-primary top-import" onClick={(event) => { returnFocus.current = event.currentTarget; setGithubOpen(true) }} disabled={busy} title="Map a public GitHub repository"><FolderGit2 size={16} aria-hidden="true" /><span>From GitHub</span></button>
        </div>
      </header>

      <aside className="sidebar">
        <nav className="side-nav" aria-label="Views" style={{ '--tab': VIEWS.indexOf(current) } as CSSProperties}>{VIEWS.map(({ id, label, short, icon: Icon }) => <button key={id} className="nav-item" aria-label={label} aria-current={view === id ? 'page' : undefined} onClick={() => show(id)}><Icon size={18} aria-hidden="true" /><span className="nav-long">{label}</span><span className="nav-short">{short}</span>{counts[id] !== undefined && <small>{counts[id]}</small>}</button>)}</nav>
        {hubs.length > 0 && <div className="side-files"><h2>Most connected</h2>{hubs.map((hub) => <button key={hub.path} title={`${hub.path}: used by ${hub.usedBy}, imports ${hub.imports}`} className="side-file" aria-current={hub.path === selected?.path || undefined} onClick={() => select(hub.path)}><span>{fileName(hub.path)}</span><small>{hub.usedBy + hub.imports}</small></button>)}</div>}
        <p className="privacy">Your files stay in this browser. Nothing is uploaded.</p>
      </aside>

      <main className="content" id="content" tabIndex={-1}>
        <div className="page-heading">
          <div className="heading-copy"><h1 key={`${view}:${repo.name}`}><span>{view === 'overview' ? repo.name : current.label}</span></h1><p>{subtitleFor(view, repo)}</p>{view === 'overview' && repo.source === 'demo' && <p>This is a small sample. Map a GitHub repository or open your own project.</p>}{view === 'overview' && unlinked.length > 0 && <p>{unlinked.length > 2 ? `${unlinked.slice(0, 2).join(', ')} and ${unlinked.length - 2} other languages` : unlinked.join(' and ')} files are listed, but RepoAtlas can’t follow their links yet.</p>}</div>
          {repo.source === 'local' && <div className="project-actions">{directory && <button className="button" onClick={() => void rescan()} disabled={busy} title="Read the folder again after editing files">Rescan</button>}<button className="button" onClick={closeProject} disabled={busy} title="Close this project and delete the copy kept in this browser">Close project</button></div>}
          {view === 'overview' && <div className="heading-import"><button className="button button-primary" onClick={(event) => { returnFocus.current = event.currentTarget; setGithubOpen(true) }} disabled={busy}><FolderGit2 size={16} aria-hidden="true" />From GitHub</button><button className="button" onClick={() => zipRef.current?.click()} disabled={busy}><FileArchive size={16} aria-hidden="true" />Import ZIP</button><button className="button" onClick={() => void chooseFolder()} disabled={busy}><FolderOpen size={16} aria-hidden="true" />Open project</button></div>}
        </div>
        <div aria-live="polite">
          <AnimatePresence initial={false}>
            {busy && <Feedback key="busy"><Drawing />{progress || 'Reading files and mapping imports'}</Feedback>}
            {notice && <Feedback key="notice" error={notice.error}><span>{notice.text}</span><button className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss message"><X size={16} /></button></Feedback>}
          </AnimatePresence>
        </div>
        <div ref={pageRef} key={`${view}:${repo.analyzedAt}`}>
          {view === 'overview' && <Overview {...viewProps} />}
          {view === 'routes' && <RoutesView {...viewProps} />}
          {view === 'modules' && <ModulesView {...viewProps} />}
          {view === 'tests' && <TestsView {...viewProps} />}
          {view === 'checks' && <ChecksView {...viewProps} />}
        </div>
        <p className="page-footer">{unresolved > 0 && <>{plural(unresolved, 'local import')} couldn’t be matched to a file{view === 'checks' ? '' : ' (see Checks)'}. </>}RepoAtlas reads source text and doesn’t run it, so some links can be missing.</p>
      </main>
      {dragging && <div className="drop-overlay"><strong>Drop a project folder or ZIP to map it</strong></div>}
    </div>
    {githubOpen && <GitHubDialog onClose={() => { setGithubOpen(false); requestAnimationFrame(() => returnFocus.current?.focus()) }} onOpen={(link) => { setGithubOpen(false); void load(() => readGitHub(link, (done, total) => setProgress(`Getting ${done.toLocaleString()} of ${total.toLocaleString()} files from GitHub`))) }} />}
    <AnimatePresence>{searchOpen && <SearchDialog files={repo.files} onClose={closeSearch} onOpen={(path, target) => { closeSearch(); jump(path, target) }} />}</AnimatePresence>
  </MotionConfig>
}

function subtitleFor(view: View, repo: RepoModel) {
  if (view !== 'overview') return repo.name
  const exported = repo.files.reduce((total, file) => total + file.symbols.length, 0)
  return [plural(repo.files.length, 'file'), plural(repo.edges.length, 'internal import'), plural(repo.routes.length, 'route'), plural(exported, 'export'), plural(repo.tests.length, 'test file')].join(', ')
}

function Feedback({ error, children }: { error?: boolean; children: ReactNode }) { return <motion.div className={`notice ${error ? 'notice-error' : ''}`} role={error ? 'alert' : undefined} initial={{ clipPath: 'inset(0 100% 0 0)' }} animate={{ clipPath: 'inset(0 0% 0 0)' }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>{children}</motion.div> }
