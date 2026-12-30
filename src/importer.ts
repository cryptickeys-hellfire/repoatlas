import { isCode, isIgnored, isMappable, rootManifest } from './analyzer'

export type SourceFile = { path: string; content: string }
/** `skipped` counts documents and data files left out to stay within the file limit. */
export type Project = { name: string; files: SourceFile[]; skipped: number }
type Entry = { path: string; size: number; read: () => Promise<string> }

export const MAX_FILES = 3000
const MAX_BYTES = 40 * 1024 * 1024
const MAX_ZIP_BYTES = 100 * 1024 * 1024
const MAX_FILE_BYTES = 600_000
const MAX_VISITED = 60_000

type DirectoryPicker = (options?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandle>
/** Reads folders directly, skipping node_modules. Only Chromium browsers have it. */
export const directoryPicker = () => (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker?.bind(window) as DirectoryPicker | undefined

export async function readZip(file: File): Promise<Project> {
  if (file.size > MAX_ZIP_BYTES) throw new Error('That ZIP is larger than 100 MB. Choose a smaller source archive.')
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(file).catch(() => { throw new Error('That file couldn’t be read as a ZIP. Export the project again and retry.') })
  const items = Object.values(zip.files).filter((item) => !item.dir)
  return collect(items.map((item) => ({ path: item.name, size: (item as typeof item & { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0, read: () => item.async('string') })), '')
}

/** The older folder input, which lists every file up front. */
export function readFileList(files: File[]) {
  return collect(files.map((file) => ({ path: file.webkitRelativePath || file.name, size: file.size, read: () => file.text() })), '')
}

export async function readDirectory(directory: FileSystemDirectoryHandle): Promise<Project> {
  const entries: Entry[] = []
  let visited = 0
  const walk = async (folder: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
    const folders: Promise<void>[] = []
    for await (const [name, handle] of (folder as unknown as { entries: () => AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      const path = `${prefix}${name}`
      if (++visited > MAX_VISITED) throw new Error('That folder holds too many files to map. Open one project inside it instead.')
      if (handle.kind === 'directory') { if (!isIgnored(path)) folders.push(walk(handle as FileSystemDirectoryHandle, `${path}/`)) }
      else if (isMappable(path)) { const file = await (handle as FileSystemFileHandle).getFile(); entries.push({ path, size: file.size, read: () => file.text() }) }
    }
    await Promise.all(folders)
  }
  await walk(directory, '')
  return collect(entries, directory.name)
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
        else if (isMappable(path)) { const file = await new Promise<File>((resolve, reject) => (item as FileSystemFileEntry).file(resolve, reject)); entries.push({ path, size: file.size, read: () => file.text() }) }
      }
    }
    await Promise.all(folders)
  }
  await walk(root, '')
  return collect(entries, root.name)
}

/** `folder` is the project's own folder name, or empty when paths may still start with it. */
async function collect(all: Entry[], folder: string): Promise<Project> {
  let chosen = all.map((entry) => ({ ...entry, path: entry.path.replace(/\\/g, '/') })).filter((entry) => isMappable(entry.path) && entry.size <= MAX_FILE_BYTES)
  const total = chosen.length
  // Large projects lose documents and data first, because they carry no imports.
  if (total > MAX_FILES) chosen = chosen.filter((entry) => isCode(entry.path) || /\.(css|scss|sass|less)$|(^|\/)(package|[jt]sconfig[\w.-]*)\.json$/i.test(entry.path))
  if (chosen.length > MAX_FILES) throw new Error(`This project has ${chosen.length.toLocaleString()} source files, and the limit is ${MAX_FILES.toLocaleString()}. Open one package or subfolder instead.`)
  if (chosen.reduce((sum, entry) => sum + entry.size, 0) > MAX_BYTES) throw new Error('This project has more than 40 MB of source. Open one package or subfolder instead.')
  if (!chosen.length) throw new Error('No JavaScript or TypeScript project files found. Choose a source folder or a ZIP of one.')

  const root = chosen[0].path.split('/')[0]
  const shared = !folder && chosen.every((entry) => entry.path.startsWith(`${root}/`)) ? root : ''
  const files: SourceFile[] = []
  for (let at = 0; at < chosen.length; at += 100) files.push(...await Promise.all(chosen.slice(at, at + 100).map(async (entry) => ({ path: shared ? entry.path.slice(shared.length + 1) : entry.path, content: await entry.read() }))))

  let declared: unknown
  try { declared = JSON.parse(rootManifest(files)?.content ?? '{}').name } catch { /* malformed manifests are still explorable */ }
  return { name: (typeof declared === 'string' && declared) || folder || shared || 'Local repository', files: files.filter((file) => file.content.length <= MAX_FILE_BYTES), skipped: total - chosen.length }
}
