import { memo, type ReactNode } from 'react'
import type { RepoFile } from '../analyzer'
import { fileName, folderName } from '../graph'

export function PanelHeader({ title, meta, action }: { title: string; meta?: string; action?: ReactNode }) {
  return <div className="panel-header"><h2>{title}</h2>{meta && <span className="panel-meta">{meta}</span>}{action && <div className="panel-action">{action}</div>}</div>
}

/** The survey mark, drawn by hand over and over while something loads. */
export function Drawing() {
  return <svg className="drawing" width="24" height="22" viewBox="0 0 24 22" aria-hidden="true"><path pathLength={1} d="M12 2 22.5 20.5h-21Z" /><circle cx="12" cy="14.4" r="2.7" /></svg>
}

export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state"><strong>{title}</strong><p>{text}</p>{action}</div>
}

/** Name over folder. Used by every file row, so they all truncate and align the same way. */
export function FileLabel({ path }: { path: string }) {
  return <span className="file-label"><strong>{fileName(path)}</strong><small>{folderName(path)}</small></span>
}

// Memoised because a project can list 1,500 of these and only two change per selection.
export const FileRow = memo(function FileRow({ file, selected, onSelect, meta }: { file: RepoFile; selected: boolean; onSelect: (path: string) => void; meta: string }) {
  return <button className="row" aria-current={selected || undefined} title={file.path} onClick={() => onSelect(file.path)}><FileLabel path={file.path} /><span className="row-meta">{meta}</span></button>
})
