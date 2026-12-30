import { isIgnored, isMappable, isSource, rootManifest, unreadReason } from './analyzer'
import type { RepositoryLink } from './github'

/** `note` says why a file is listed without its text. */
export type SourceFile = { path: string; content: string; note?: string }
export type Project = {
  name: string
  files: SourceFile[]
  /** Documents, data and media left out to stay within the file limit. */
  skipped: number
  /** Files the browser or GitHub would not hand over. */
  unreadable: number
  /** GitHub shortens the file list of enormous repositories. */
  partial?: boolean
}
type Options = { folder?: string; name?: string; batch?: number; onProgress?: (done: number, total: number) => void }
/** Ends the import, unlike a single file that can't be read. */
class ImportError extends Error {}
type Entry = { path: string; size: number; read: () => Promise<string> }

export const MAX_FILES = 3000
const MAX_BYTES = 40 * 1024 * 1024
const MAX_ZIP_BYTES = 100 * 1024 * 1024
const MAX_VISITED = 250_000

type DirectoryPicker = (options?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandle>
/** Reads folders directly, skipping node_modules. Only Chromium browsers have it. */
export const directoryPicker = () => (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker?.bind(window) as DirectoryPicker | undefined

export async function readZip(file: File): Promise<Project> {
  if (file.size > MAX_ZIP_BYTES) throw new Error('That ZIP is larger than 100 MB. Choose a smaller source archive.')
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(file).catch(() => { throw new Error('That file couldn’t be read as a ZIP. Export the project again and retry.') })
  const items = Object.values(zip.files).filter((item) => !item.dir)
  return collect(items.map((item) => ({ path: item.name, size: (item as typeof item & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0, read: () => item.async('string') })))
}

/** The older folder input, which lists every file up front. */
export function readFileList(files: File[]) {
  return collect(files.map((file) => ({ path: file.webkitRelativePath || file.name, size: file.size, read: () => file.text() })))
}

const entryFor = (path: string, file?: File): Entry => ({ path, size: file?.size ?? 0, read: () => file ? file.text() : Promise.reject(new Error('unreadable')) })

export async function readDirectory(directory: FileSystemDirectoryHandle): Promise<Project> {
  const entries: Entry[] = []
  let visited = 0
  const walk = async (folder: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
    const folders: Promise<void>[] = []
    for await (const [name, handle] of (folder as unknown as { entries: () => AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      const path = `${prefix}${name}`
      if (++visited > MAX_VISITED) throw new Error('That folder holds too many files to map. Open one project inside it instead.')
      if (handle.kind === 'directory') { if (!isIgnored(path)) folders.push(walk(handle as FileSystemDirectoryHandle, `${path}/`)) }
      else if (isMappable(path)) { const file = await (handle as FileSystemFileHandle).getFile().catch(() => undefined); entries.push(entryFor(path, file)) }
    }
    await Promise.all(folders)
  }
  await walk(directory, '')
  return collect(entries, { folder: directory.name })
}

/** A dropped folder, for browsers that cannot hand over a directory they can read again later. */
export async function readDroppedFolder(root: FileSystemDirectoryEntry): Promise<Project> {
  const entries: Entry[] = []
  let visited = 0
  const walk = async (folder: FileSystemDirectoryEntry, prefix: string): Promise<void> => {
    const reader = folder.createReader()
    const folders: Promise<void>[] = []
    // Each call returns one batch, and an empty batch marks the end.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (!batch.length) break
      if ((visited += batch.length) > MAX_VISITED) throw new Error('That folder holds too many files to map. Open one project inside it instead.')
      for (const item of batch) {
        const path = `${prefix}${item.name}`
        if (item.isDirectory) { if (!isIgnored(path)) folders.push(walk(item as FileSystemDirectoryEntry, `${path}/`)) }
        else if (isMappable(path)) { const file = await new Promise<File | undefined>((resolve) => (item as FileSystemFileEntry).file(resolve, () => resolve(undefined))); entries.push(entryFor(path, file)) }
      }
    }
    await Promise.all(folders)
  }
  await walk(root, '')
  return collect(entries, { folder: root.name })
}

/** Public repositories only. The browser asks GitHub directly: once for the file list, then once per text file. */
export async function readGitHub({ owner, repo, tree }: RepositoryLink, onProgress: Options['onProgress']): Promise<Project> {
  type Listing = { tree: { path: string; type: string; mode: string; size?: number }[]; truncated: boolean }
  const list = async (ref: string) => {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`).catch(() => { throw new ImportError('GitHub couldn’t be reached. Check your connection and try again.') })
    if (response.ok) return await response.json() as Listing
    if (response.status === 403 || response.status === 429) {
      const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
      const wait = reset > Date.now() ? ` Try again in about ${Math.ceil((reset - Date.now()) / 60_000)} min, or` : ' Try again later, or'
      throw new ImportError(`GitHub limits how many repositories one connection can open each hour.${wait} download the ZIP from GitHub and import that.`)
    }
    if (response.status === 409) throw new ImportError(`${owner}/${repo} is empty.`)
    if (response.status !== 404 && response.status !== 422) throw new ImportError(`GitHub answered with an error (${response.status}). Try again in a moment.`)
    return undefined
  }

  // In /tree/a/b/c the branch may be a, a/b, or a/b/c, so try the shortest first.
  let ref = 'HEAD', folder = '', listing: Listing | undefined
  for (let length = Math.min(1, tree.length); !listing && length <= Math.min(3, tree.length); length++) {
    ref = tree.slice(0, length).join('/') || 'HEAD'; folder = tree.slice(length).join('/')
    listing = await list(ref)
  }
  if (!listing) throw new ImportError(tree.length ? `GitHub has no public ${owner}/${repo} with that branch. Check the link.` : `GitHub has no public repository called ${owner}/${repo}. If it’s private, open it from your computer instead.`)

  const prefix = folder && `${folder}/`
  // Mode 120000 is a symbolic link, whose content is only another path.
  const files = listing.tree.filter((item) => item.type === 'blob' && item.mode !== '120000' && item.path.startsWith(prefix))
  if (prefix && !files.length) throw new ImportError(`${owner}/${repo} has no folder called ${folder}.`)
  const base = `https://raw.githubusercontent.com/${owner}/${repo}/${ref.split('/').map(encodeURIComponent).join('/')}/`
  const read = async (path: string) => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(base + path.split('/').map(encodeURIComponent).join('/')).catch(() => undefined)
      if (response?.ok) return response.text()
      if (response?.status === 429) throw new ImportError('GitHub is limiting downloads from this connection. Try again later, or download the ZIP from GitHub and import that.')
      if (attempt === 2 || response?.status === 404) throw new Error('unreadable')
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)))
    }
  }
  const project = await collect(files.map((item) => ({ path: item.path.slice(prefix.length), size: item.size ?? 0, read: () => read(item.path) })), { name: `${owner}/${repo}${folder && `/${folder}`}`, batch: 40, onProgress })
  return { ...project, partial: listing.truncated }
}

async function collect(all: Entry[], { folder = '', name, batch = 100, onProgress }: Options = {}): Promise<Project> {
  const found = all.map((entry) => ({ ...entry, path: entry.path.replace(/\\/g, '/') })).filter((entry) => isMappable(entry.path)).map((entry) => ({ ...entry, note: unreadReason(entry.path, entry.size) }))
  if (!found.length) throw new Error('There are no files to map there. Build output and downloaded packages are skipped.')
  // Over the limit, code and the files that explain it stay, then other text. Images and data go first.
  const rank = (entry: { path: string; note?: string }) => isSource(entry.path) && !entry.note ? 0 : /\.(css|scss|sass|less)$|(^|\/)(package|[jt]sconfig[\w.-]*)\.json$|(^|\/)(Cargo\.toml|go\.mod|pubspec\.yaml|pyproject\.toml)$/i.test(entry.path) ? 0 : entry.note ? 2 : 1
  const code = found.filter((entry) => rank(entry) === 0).length
  if (code > MAX_FILES) throw new Error(`This project has ${code.toLocaleString()} source files, and the limit is ${MAX_FILES.toLocaleString()}. Open one package or subfolder instead.`)
  const chosen = found.length > MAX_FILES ? found.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_FILES) : found
  if (chosen.reduce((sum, entry) => sum + (entry.note ? 0 : entry.size), 0) > MAX_BYTES) throw new Error('This project has more than 40 MB of text. Open one package or subfolder instead.')

  const root = chosen[0].path.split('/')[0]
  const shared = !folder && chosen.every((entry) => entry.path.startsWith(`${root}/`)) ? root : ''
  const files: SourceFile[] = []
  for (let at = 0; at < chosen.length; at += batch) {
    // One locked or vanished file shouldn't cost the whole map.
    const read = await Promise.all(chosen.slice(at, at + batch).map(async (entry) => ({ path: shared ? entry.path.slice(shared.length + 1) : entry.path, note: entry.note, content: entry.note ? '' : await entry.read().catch((error) => { if (error instanceof ImportError) throw error; return undefined }) })))
    for (const file of read) if (file.content !== undefined) {
      // An unknown format that turns out not to be text.
      const note = file.note ?? (file.content.slice(0, 8000).includes('\0') ? unreadReason('.bin', 0) : undefined)
      files.push(note ? { path: file.path, content: '', note } : { path: file.path, content: file.content })
    }
    onProgress?.(Math.min(at + batch, chosen.length), chosen.length)
  }
  if (!files.length) throw new Error('None of those files could be read. Try again, or import a ZIP.')

  // A manifest deeper down names only its own part, such as a website inside a larger project.
  const manifest = rootManifest(files)
  let declared: unknown
  try { if (manifest && !manifest.path.includes('/')) declared = JSON.parse(manifest.content).name } catch { /* malformed manifests are still explorable */ }
  return { name: name || (typeof declared === 'string' && declared) || folder || shared || 'Local repository', files, skipped: found.length - chosen.length, unreadable: chosen.length - files.length }
}
