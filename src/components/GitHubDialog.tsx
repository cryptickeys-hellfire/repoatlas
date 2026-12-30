import { useEffect, useRef, useState, type FormEvent } from 'react'
import { parseRepository, type RepositoryLink } from '../github'

/** A native dialog, so the browser handles focus, Escape, and the page behind it. */
export default function GitHubDialog({ onOpen, onClose }: { onOpen: (link: RepositoryLink) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close() }, [])

  function submit(event: FormEvent) {
    event.preventDefault()
    const link = parseRepository(text)
    if (link) onOpen(link)
    else setInvalid(true)
  }

  return <dialog ref={dialog} className="github-dialog" aria-labelledby="github-title" onCancel={(event) => { event.preventDefault(); onClose() }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <form onSubmit={submit} noValidate>
      <h2 id="github-title">Map a GitHub repository</h2>
      <label htmlFor="github-link">Link to a public repository</label>
      <input id="github-link" autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} inputMode="url" placeholder="github.com/owner/name" value={text} aria-invalid={invalid} aria-describedby={invalid ? 'github-error github-help' : 'github-help'} onChange={(event) => { setText(event.target.value); setInvalid(false) }} />
      {invalid && <p id="github-error" className="github-error" role="alert">That isn’t a GitHub repository link. It should look like github.com/owner/name.</p>}
      <p id="github-help">Your browser gets the files straight from GitHub. A link to a folder maps only that folder. For a private repository, open it from your computer instead.</p>
      <div className="github-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button button-primary">Map repository</button></div>
    </form>
  </dialog>
}
