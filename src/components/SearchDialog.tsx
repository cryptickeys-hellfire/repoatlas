import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Search, X } from 'lucide-react'
import type { RepoFile } from '../analyzer'
import { fileName } from '../graph'
import { FileLabel } from './ui'

export default function SearchDialog({ files, onOpen, onClose }: { files: RepoFile[]; onOpen: (path: string, line?: number) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const dialogRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const needle = query.trim().toLowerCase()
  const results = useMemo(() => {
    if (!needle) return { total: files.length, items: files.slice(0, 8).map((file) => ({ file, symbol: undefined })) }
    // Best matches first: exact names, then names that start with the text, then any other mention.
    const score = (name: string) => { const text = name.toLowerCase(); return text === needle ? 0 : text.startsWith(needle) ? 1 : text.includes(needle) ? 2 : 9 }
    const all = files.flatMap((file) => {
      const name = fileName(file.path)
      const own = Math.min(score(name), score(name.replace(/\.[^.]+$/, '')))
      const symbol = file.symbols.reduce<RepoFile['symbols'][number] | undefined>((best, item) => score(item.name) < (best ? score(best.name) : 9) ? item : best, undefined)
      const bySymbol = symbol ? score(symbol.name) + 0.5 : 9
      const rank = Math.min(own, bySymbol, file.path.toLowerCase().includes(needle) ? 3 : 9, file.role.toLowerCase().includes(needle) ? 4 : 9)
      return rank < 9 ? [{ file, symbol: bySymbol < own ? symbol : undefined, rank }] : []
    }).sort((a, b) => a.rank - b.rank)
    return { total: all.length, items: all.slice(0, 12) }
  }, [files, needle])

  useEffect(() => { listRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [active])

  function onKeyDown(event: React.KeyboardEvent) {
    const count = results.items.length
    if (event.key === 'Escape') { event.preventDefault(); onClose() }
    else if (event.key === 'ArrowDown' && count) { event.preventDefault(); setActive((active + 1) % count) }
    else if (event.key === 'ArrowUp' && count) { event.preventDefault(); setActive((active - 1 + count) % count) }
    else if (event.key === 'Enter' && results.items[active] && (event.target as HTMLElement).tagName === 'INPUT') { event.preventDefault(); onOpen(results.items[active].file.path, results.items[active].symbol?.line) }
    else if (event.key === 'Tab') {
      const stops = [...(dialogRef.current?.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])') ?? [])]
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1]
      if (document.activeElement === edge) { event.preventDefault(); (event.shiftKey ? stops[stops.length - 1] : stops[0]).focus() }
    }
  }

  return <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <motion.section ref={dialogRef} className="search-modal" role="dialog" aria-modal="true" aria-label="Search repository" onKeyDown={onKeyDown} initial={{ y: -20, clipPath: 'inset(0 0 85% 0)' }} animate={{ y: 0, clipPath: 'inset(0 0 0% 0)' }} exit={{ y: -8, transition: { duration: 0.15 } }} transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}>
      <div className="search-field"><Search size={18} aria-hidden="true" /><input autoFocus role="combobox" aria-expanded="true" aria-controls="search-results" aria-activedescendant={results.items[active] ? `search-option-${active}` : undefined} aria-label="Search files and exported symbols" placeholder="Search files and exported symbols" value={query} onChange={(event) => { setQuery(event.target.value); setActive(0) }} /><button className="icon-button" onClick={onClose} aria-label="Close search"><X size={18} /></button></div>
      <div className="search-results" id="search-results" role="listbox" aria-label="Matching files" ref={listRef}>
        {results.items.map(({ file, symbol }, index) => {
          return <button className="row" role="option" tabIndex={-1} id={`search-option-${index}`} aria-selected={index === active} key={file.path} onPointerMove={() => { if (index !== active) setActive(index) }} onClick={() => onOpen(file.path, symbol?.line)}><FileLabel path={file.path} /><span className="row-meta">{symbol ? `${symbol.name}, line ${symbol.line}` : file.role}</span></button>
        })}
        {!results.items.length && <p className="search-empty">Nothing matches “{query.trim()}”. Try part of a file name, folder, or exported symbol.</p>}
      </div>
      <div className="search-hint"><span role="status">{results.total > results.items.length ? `Showing ${results.items.length} of ${results.total} files` : `${results.total} ${results.total === 1 ? 'file' : 'files'}`}</span><span className="search-keys"><kbd>↑</kbd><kbd>↓</kbd> move <kbd>Enter</kbd> open <kbd>Esc</kbd> close</span></div>
    </motion.section>
  </motion.div>
}
