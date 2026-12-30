import { memo, type ReactNode } from 'react'
import { BookOpen, FileCode2, FileJson, FileText, Palette } from 'lucide-react'
import { isCode, type RepoFile } from '../analyzer'
import { fileName, folderName } from '../graph'

export function PanelHeader({ title, meta, action }: { title: string; meta?: string; action?: ReactNode }) {
  return <div className="panel-header"><h2>{title}</h2>{meta && <span className="panel-meta">{meta}</span>}{action && <div className="panel-action">{action}</div>}</div>
}

export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon" aria-hidden="true">{icon}</span><strong>{title}</strong><p>{text}</p>{action}</div>
}

export function FileIcon({ path }: { path: string }) {
  const props = { className: 'file-icon', size: 16, 'aria-hidden': true }
  if (/\.json$/i.test(path)) return <FileJson {...props} />
  if (/\.mdx?$/i.test(path)) return <BookOpen {...props} />
  if (/\.s?css$/i.test(path)) return <Palette {...props} />
  if (isCode(path)) return <FileCode2 {...props} />
  return <FileText {...props} />
}

/** Name over folder. Used by every file row, so they all truncate and align the same way. */
export function FileLabel({ path }: { path: string }) {
  return <span className="file-label"><strong>{fileName(path)}</strong><small>{folderName(path)}</small></span>
}

// Memoised because a project can list 1,500 of these and only two change per selection.
export const FileRow = memo(function FileRow({ file, selected, onSelect, meta }: { file: RepoFile; selected: boolean; onSelect: (path: string) => void; meta: string }) {
  return <button className="row" aria-current={selected || undefined} title={file.path} onClick={() => onSelect(file.path)}><FileIcon path={file.path} /><FileLabel path={file.path} /><span className="row-meta">{meta}</span></button>
})
