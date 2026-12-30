import { useMemo } from 'react'
import { FileCode2 } from 'lucide-react'
import type { RepoFile } from '../analyzer'
import { EmptyState, PanelHeader } from './ui'

const MAX_LINES = 400
const TOKENS = /(\/\/.*$|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(import|export|from|default|const|let|var|function|return|if|else|for|while|async|await|new|class|extends|interface|type|enum|throw|try|catch|finally|switch|case|break)\b/g

/** Light, line-by-line colouring for scanning. Imported text only ever renders as React text nodes. */
function highlight(line: string) {
  const parts: React.ReactNode[] = []
  let last = 0
  for (const match of line.matchAll(TOKENS)) {
    const at = match.index ?? 0
    if (at > last) parts.push(line.slice(last, at))
    parts.push(<span key={at} className={match[1] ? 'tok-comment' : match[2] ? 'tok-string' : 'tok-keyword'}>{match[0]}</span>)
    last = at + match[0].length
  }
  parts.push(line.slice(last))
  return parts
}

export function SourcePanel({ file, action, id }: { file?: RepoFile; action?: React.ReactNode; id?: string }) {
  const isCode = Boolean(file && /\.([tj]sx?|[mc]js)$/i.test(file.path))
  const lines = useMemo(() => (file?.content ?? '').split(/\r?\n/).slice(0, MAX_LINES), [file])
  return <section className="panel source-panel" id={id} tabIndex={id ? -1 : undefined} aria-label="Source preview">
    <PanelHeader title="Source" meta={file ? `${file.lines.toLocaleString()} ${file.lines === 1 ? 'line' : 'lines'}, read-only` : undefined} action={action} />
    {file ? <>
      <div className="source-path"><code>{file.path}</code></div>
      <pre key={file.path} className="source-code" tabIndex={0} aria-label={`Source of ${file.path}`}>{lines.map((line, index) => <div className="code-line" key={index}><span className="line-number" aria-hidden="true">{index + 1}</span><code>{line ? (isCode ? highlight(line) : line) : ' '}</code></div>)}{file.lines > lines.length && <div className="code-more">Showing the first {MAX_LINES} lines. {(file.lines - lines.length).toLocaleString()} more in the file.</div>}</pre>
    </> : <EmptyState icon={<FileCode2 size={20} />} title="No file selected" text="Pick a file to read its source here." />}
  </section>
}
