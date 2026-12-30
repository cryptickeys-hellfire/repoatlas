import { mask } from './mask.ts'
import type { Reading } from './languages.ts'

type Source = { path: string; content: string }
type Module = { file: string; path: string[]; crate: Crate }
type Crate = { root: string; modules: Map<string, string> }

/** Far deeper than real code nests. Without a limit, a broken file could use up all memory. */
const MAX_DEPTH = 24

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const join = (folder: string, name: string) => {
  const output: string[] = []
  for (const part of `${folder}/${name}`.split('/')) if (part === '..') output.pop(); else if (part && part !== '.') output.push(part)
  return output.join('/')
}

/** Files cargo compiles on its own, without another file naming them. */
const ROOT = /(^|\/)(src\/(main|lib)|src\/bin\/([^/]+|[^/]+\/main)|(examples|benches|tests)\/([^/]+|[^/]+\/main)|build)\.rs$/

/** Finds `mod name;` lines, following the inline `mod name { }` blocks around them. */
function moduleLines(code: string, content: string) {
  const found: { name: string; inside: string[]; at?: string }[] = []
  const open: { name: string; depth: number }[] = []
  let depth = 0
  for (const match of code.matchAll(/[{}]|\bmod\s+(?:r#)?(\w+)\s*([;{])/g)) {
    if (match[0] === '{') depth++
    else if (match[0] === '}') { depth--; if (open.length && open[open.length - 1].depth === depth) open.pop() }
    else if (match[2] === '{') { open.push({ name: match[1], depth }); depth++ }
    else if (open.length < MAX_DEPTH) {
      const before = content.slice(Math.max(0, match.index - 200), match.index)
      found.push({ name: match[1], inside: open.map((item) => item.name), at: /#\[path\s*=\s*"([^"]+)"\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?$/.exec(before)?.[1] })
    }
  }
  return found
}

/** Spreads `a::{b, c::{self, d}}` into separate paths. */
function usePaths(text: string): string[][] {
  const paths: string[][] = []
  let prefix: string[] = [], current: string[] = []
  const stack: string[][] = []
  const flush = () => { if (current.length > prefix.length || current.length && !stack.length) paths.push(current); current = [...prefix] }
  for (const [token] of text.replace(/\bas\s+\w+/g, '').matchAll(/(?:r#)?\w+|[{},*]/g)) {
    if (token === '{' && stack.length >= MAX_DEPTH) break
    if (token === '{') { stack.push(prefix); prefix = current; current = [...prefix] }
    else if (token === '}') { flush(); prefix = stack.pop() ?? []; current = [...prefix] }
    else if (token === ',') flush()
    else current.push(token.replace('r#', ''))
    if (paths.length > 2000 || current.length > 100) break
  }
  flush()
  return paths
}

/** Follows modules, `use` lines and written-out paths. Macros and generated code are not seen. */
export function rustReader(sources: Source[]) {
  const rust = sources.filter((file) => file.path.endsWith('.rs'))
  const contents = new Map(rust.map((file) => [file.path, file.content]))
  const known = new Set(contents.keys())
  const code = new Map(rust.map((file) => [file.path, mask(file.content, 'rust')]))
  const missing = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  const modules = new Map<string, Module>()

  // Cargo.toml names each crate and may move its main files.
  const names = new Map<string, string>()
  const roots = new Set<string>()
  for (const { path, content } of sources) {
    if (!/(^|\/)Cargo\.toml$/.test(path)) continue
    const dir = folderOf(path)
    let section = '', name = '', library = 'src/lib.rs'
    for (const line of content.split('\n')) {
      const head = /^\s*\[+\s*([\w.-]+)\s*\]+/.exec(line)
      if (head) { section = head[1]; continue }
      const pair = /^\s*(name|path)\s*=\s*"([^"]+)"/.exec(line)
      if (!pair) continue
      if (section === 'package' && pair[1] === 'name') name ||= pair[2]
      if (section === 'lib') { if (pair[1] === 'name') name = pair[2]; else library = pair[2] }
      if (/^(lib|bin|test|bench|example)$/.test(section) && pair[1] === 'path') roots.add(join(dir, pair[2]))
    }
    if (name && known.has(join(dir, library))) names.set(name.replace(/-/g, '_'), join(dir, library))
  }
  for (const path of known) if (ROOT.test(path)) roots.add(path)

  const crates = new Map<string, Crate>()
  // Libraries first, so a file shared by a library and a program belongs to the library.
  for (const root of [...roots].filter((path) => known.has(path)).sort((a, b) => Number(b.endsWith('lib.rs')) - Number(a.endsWith('lib.rs')))) {
    const crate: Crate = { root, modules: new Map() }
    crates.set(root, crate)
    const queue: { file: string; path: string[] }[] = [{ file: root, path: [] }]
    for (let head = 0; head < queue.length; head++) {
      const { file, path } = queue[head]
      crate.modules.set(path.join('::'), file)
      if (!modules.has(file)) modules.set(file, { file, path, crate })
      // main.rs, lib.rs and mod.rs keep their modules beside them; other files use a folder of the same name.
      const home = path.length === 0 || file.endsWith('/mod.rs') ? folderOf(file) : file.replace(/\.rs$/, '')
      for (const { name, inside, at } of moduleLines(code.get(file)!, contents.get(file)!)) {
        const folder = [home, ...inside].filter(Boolean).join('/')
        const target = (at ? [join(inside.length ? folder : folderOf(file), at)] : [join(folder, `${name}.rs`), join(folder, `${name}/mod.rs`)]).find((item) => known.has(item))
        if (!target) { const list = missing.get(file) ?? []; if (!list.includes(`mod ${name}`)) missing.set(file, [...list, `mod ${name}`]); continue }
        children.set(file, [...children.get(file) ?? [], target])
        const next = [...path, ...inside, name]
        if (!crate.modules.has(next.join('::')) && next.length < 40) { crate.modules.set(next.join('::'), target); queue.push({ file: target, path: next }) }
      }
    }
  }

  /** The deepest module on the path. What follows it is an item inside that file. */
  const deepest = (crate: Crate, path: string[]) => {
    for (let length = path.length; length >= 0; length--) { const file = crate.modules.get(path.slice(0, length).join('::')); if (file) return file }
    return undefined
  }
  const locate = (from: Module | undefined, path: string[]) => {
    const [first, ...rest] = path
    const library = names.get(first)
    if (from) {
      if (first === 'crate') return deepest(from.crate, rest)
      if (first === 'self') return deepest(from.crate, [...from.path, ...rest])
      if (first === 'super') {
        let up = 0
        while (path[up] === 'super') up++
        return up <= from.path.length ? deepest(from.crate, [...from.path.slice(0, from.path.length - up), ...path.slice(up)]) : undefined
      }
      if (from.crate.modules.has([...from.path, first].join('::'))) return deepest(from.crate, [...from.path, ...path])
    }
    return library && crates.has(library) ? deepest(crates.get(library)!, rest) : undefined
  }

  return {
    roots,
    read(path: string, content: string): Reading {
      const text = code.get(path)!
      const from = modules.get(path)
      const targets = new Set(children.get(path))
      const imports = new Set<string>()
      // Every `use` ends at a semicolon, so splitting there keeps this quick on any input.
      for (const line of text.split(';')) for (const item of usePaths(/\buse\s+([^;]*)$/.exec(line)?.[1] ?? '')) { imports.add(item.join('::')); const file = locate(from, item); if (file) targets.add(file) }
      for (const match of text.matchAll(/(?<![\w:])\w+(?:::\w+)+/g)) { const item = match[0].split('::'); if (/^(crate|self|super)$/.test(item[0]) || names.has(item[0])) { const file = locate(from, item); if (file) targets.add(file) } }
      const symbols = [...text.matchAll(/^pub(?:\([^)\n]*\))?\s+(?:(?:async|unsafe|const|default|extern(?:\s+"[^"]*")?)\s+)*(fn|struct|enum|trait|type|union|static|const|mod)\s+(?:mut\s+)?(?:r#)?(\w+)/gm)].map((match) => ({ name: match[2], index: match.index, kind: match[1] }))
      const routes = [
        ...[...content.matchAll(/#\[(get|post|put|patch|delete)\(\s*"(\/[^"\n]*)"/g)].map((match) => ({ path: match[2], method: match[1], index: match.index })),
        ...[...content.matchAll(/\.route\(\s*"(\/[^"\n]*)"\s*,\s*(?:\w+::)*(get|post|put|patch|delete)?\b/g)].map((match) => ({ path: match[1], method: match[2] ?? '', index: match.index })),
      ].filter((route) => text[route.index] !== ' ')
      return { links: [...targets].map((to) => ({ to, soft: true })), imports: [...imports], unresolved: missing.get(path) ?? [], symbols, routes, entry: roots.has(path) && !/(^|\/)(tests|benches|examples)\/|(^|\/)build\.rs$/.test(path) }
    },
  }
}
