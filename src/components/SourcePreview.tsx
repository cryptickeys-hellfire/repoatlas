import { useEffect, useMemo, useRef, useState } from 'react'
import { isCode, type RepoFile } from '../analyzer'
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

export function SourcePanel({ file, line, action, id }: { file?: RepoFile; line?: number; action?: React.ReactNode; id?: string }) {
  const colored = Boolean(file && isCode(file.path))
  const [expanded, setExpanded] = useState<string>()
  const all = expanded === file?.path || (line ?? 0) > MAX_LINES
  const lines = useMemo(() => (file?.content ?? '').split(/\r?\n/).slice(0, all ? undefined : MAX_LINES), [file, all])
  const code = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const row = line ? code.current?.children[line - 1] as HTMLElement | undefined : undefined
    if (row && code.current) code.current.scrollTop = row.offsetTop - code.current.offsetTop - code.current.clientHeight / 3
  }, [file, line])
  return <section className="panel source-panel" id={id} tabIndex={id ? -1 : undefined} aria-label="Source preview">
    <PanelHeader title="Source" meta={file ? `${file.lines.toLocaleString()} ${file.lines === 1 ? 'line' : 'lines'}, read-only` : undefined} action={action} />
    {file ? <>
      <div className="source-path"><code>{file.path}</code></div>
      <pre key={file.path} ref={code} className="source-code" tabIndex={0} aria-label={`Source of ${file.path}`}>{lines.map((text, index) => <div className="code-line" key={index} data-target={index + 1 === line || undefined}><span className="line-number" aria-hidden="true">{index + 1}</span><code>{text ? (colored ? highlight(text) : text) : ' '}</code></div>)}{file.lines > lines.length && <div className="code-more">Showing the first {MAX_LINES} lines.<button className="link-button" onClick={() => setExpanded(file.path)}>Show all {file.lines.toLocaleString()}</button></div>}</pre>
    </> : <EmptyState title="No file selected" text="Pick a file to read its source here." />}
  </section>
}
