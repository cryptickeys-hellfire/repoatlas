import type { SourceFile } from './importer'

/** The open project, kept in this browser's own storage so a refresh does not lose it. */
export type SavedProject = { name: string; files: SourceFile[]; directory?: FileSystemDirectoryHandle }

const FLAG = 'repoatlas:saved'
const SELECTED = 'repoatlas:selected'

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('repoatlas', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('project')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('project', mode)
      const request = action(transaction.objectStore('project'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = transaction.onabort = () => reject(transaction.error)
    })
  } finally { database.close() }
}

/** Returns false when the browser has no room or blocks storage. The project still works until a refresh. */
export async function saveProject(project: SavedProject) {
  try {
    await run('readwrite', (store) => store.put(project, 'current')).catch(() => run('readwrite', (store) => store.put({ name: project.name, files: project.files }, 'current')))
    localStorage.setItem(FLAG, '1')
    return true
  } catch { void forgetProject(); return false }
}

export async function loadProject(): Promise<SavedProject | undefined> {
  try {
    if (!localStorage.getItem(FLAG)) return undefined
    const project = await Promise.race([run('readonly', (store) => store.get('current') as IDBRequest<SavedProject | undefined>), new Promise<undefined>((resolve) => setTimeout(resolve, 4000))])
    return project && Array.isArray(project.files) && project.files.length ? project : undefined
  } catch { return undefined }
}

export async function forgetProject() {
  try { localStorage.removeItem(FLAG); sessionStorage.removeItem(SELECTED); await run('readwrite', (store) => store.clear()) } catch { /* storage is blocked, so nothing was kept */ }
}

export const rememberSelection = (path: string) => { try { sessionStorage.setItem(SELECTED, path) } catch { /* optional */ } }
export const savedSelection = () => { try { return sessionStorage.getItem(SELECTED) ?? undefined } catch { return undefined } }
