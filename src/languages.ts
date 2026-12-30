import { mask, type Style } from './mask.ts'
import { rustReader } from './rust.ts'

export type Reading = {
  /** `soft` links may form loops harmlessly, because the language has no import order to break. */
  links: { to: string; soft: boolean }[]
  imports: string[]
  unresolved: string[]
  symbols: { name: string; index: number; kind: string }[]
  routes: { path: string; method: string }[]
  /** The file can be started on its own. */
  entry: boolean
}
type Source = { path: string; content: string }
type Language = { name: string; style?: Style; /** Files that can refer to each other's types by name alone. */ family?: string }

const c = (name: string): Language => ({ name, style: 'c' })
const LANGUAGES: Record<string, Language> = {
  rs: { name: 'Rust', style: 'rust' }, py: { name: 'Python', style: 'python' }, pyi: { name: 'Python', style: 'python' }, go: { name: 'Go', style: 'go' },
  java: { name: 'Java', style: 'jvm', family: 'jvm' }, kt: { name: 'Kotlin', style: 'jvm', family: 'jvm' }, kts: { name: 'Kotlin', style: 'jvm', family: 'jvm' }, scala: { name: 'Scala', style: 'jvm', family: 'jvm' }, groovy: { name: 'Groovy', style: 'jvm', family: 'jvm' },
  cs: { name: 'C#', style: 'cs', family: 'cs' }, swift: { name: 'Swift', style: 'jvm', family: 'swift' },
  c: c('C'), h: c('C/C++'), cc: c('C++'), cpp: c('C++'), cxx: c('C++'), hh: c('C++'), hpp: c('C++'), hxx: c('C++'), ino: c('Arduino'), m: c('Objective-C'), mm: c('Objective-C'), cu: c('CUDA'), glsl: c('GLSL'), vert: c('GLSL'), frag: c('GLSL'), hlsl: c('HLSL'),
  rb: { name: 'Ruby', style: 'hash', family: 'ruby' }, php: { name: 'PHP', style: 'php', family: 'php' }, dart: { name: 'Dart', style: 'jvm' },
  lua: { name: 'Lua', style: 'lua' }, zig: c('Zig'), sol: c('Solidity'), proto: c('Protocol Buffers'), gd: { name: 'GDScript', style: 'hash' }, sh: { name: 'Shell', style: 'hash' }, bash: { name: 'Shell', style: 'hash' }, hs: { name: 'Haskell', style: 'dash' },
  // Listed and readable, but their links are not followed.
  ex: { name: 'Elixir' }, exs: { name: 'Elixir' }, erl: { name: 'Erlang' }, r: { name: 'R' }, jl: { name: 'Julia' }, pl: { name: 'Perl' }, pm: { name: 'Perl' }, clj: { name: 'Clojure' }, fs: { name: 'F#' }, vb: { name: 'Visual Basic' }, ml: { name: 'OCaml' }, nim: { name: 'Nim' }, ps1: { name: 'PowerShell' }, bat: { name: 'Batch' }, asm: { name: 'Assembly' }, s: { name: 'Assembly' }, f90: { name: 'Fortran' }, pas: { name: 'Pascal' }, sql: { name: 'SQL' }, wgsl: { name: 'WGSL' }, coffee: { name: 'CoffeeScript' },
}

export const extensionOf = (path: string) => /\.([a-z\d]+)$/i.exec(path)?.[1].toLowerCase() ?? ''
export const languageOf = (path: string): Language | undefined => { const key = extensionOf(path); return Object.hasOwn(LANGUAGES, key) ? LANGUAGES[key] : undefined }

/** Languages in the project whose links can't be drawn, most files first. */
export function unlinkedLanguages(paths: string[]) {
  const counts = new Map<string, number>()
  for (const path of paths) { const language = languageOf(path); if (language && !language.style) counts.set(language.name, (counts.get(language.name) ?? 0) + 1) }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const stemOf = (path: string) => baseOf(path).replace(/\.\w+$/, '')
function join(folder: string, name: string) {
  const output: string[] = []
  for (const part of `${folder}/${name}`.split('/')) { if (part === '..') { if (!output.length) return undefined; output.pop() } else if (part && part !== '.') output.push(part) }
  return output.join('/')
}

const TYPES = /^([ \t]*)[\w \t@.()]{0,80}?\b(class|interface|enum|record|struct|protocol|object|trait|actor|module|contract|library|mixin)[ \t]+(?:class[ \t]+)?([A-Z]\w*)/gm

/** Definitions worth listing, as [pattern, group of the name, group or text of the kind]. */
const SYMBOLS: Record<string, [RegExp, number, number | string][]> = {
  py: [[/^(class|def|async[ \t]+def)[ \t]+([A-Za-z]\w*)/gm, 2, 1]],
  go: [[/^(func|type)[ \t]+([A-Z]\w*)/gm, 2, 1]],
  jvm: [[TYPES, 3, 2], [/^[\w \t]{0,40}?\bfun[ \t]+(?:<[^>\n]{0,80}>[ \t]*)?(?:[\w<>?]{1,60}\.)?(\w+)[ \t]*\(/gm, 1, 'function']],
  swift: [[TYPES, 3, 2], [/^(?:public |open |internal )?func[ \t]+(\w+)/gm, 1, 'function']],
  php: [[TYPES, 3, 2], [/^function[ \t]+(\w+)/gm, 1, 'function']],
  rb: [[TYPES, 3, 2], [/^def[ \t]+([\w.?!]+)/gm, 1, 'method']],
  types: [[TYPES, 3, 2]],
  c: [[/^(?:typedef[ \t]+)?(struct|class|enum|union)[ \t]+(?:class[ \t]+)?([A-Za-z_]\w*)[^\n;(]{0,120}\{?[ \t]*$/gm, 2, 1], [/^(?!return|else|typedef|using|if\b|for\b|while\b|switch\b)[A-Za-z_][\w \t*&:<>]{0,100}?[ \t*&]([A-Za-z_][\w:~]*)[ \t]*\([^;\n]{0,200}$/gm, 1, 'function']],
  lua: [[/^(?:local[ \t]+)?function[ \t]+([\w.:]+)/gm, 1, 'function']],
  sh: [[/^(?:function[ \t]+)?([\w-]+)[ \t]*\(\)/gm, 1, 'function']],
  zig: [[/^pub[ \t]+(fn|const)[ \t]+(\w+)/gm, 2, 1]],
}
const symbolRules = (extension: string, language: Language) => SYMBOLS[extension] ?? (language.family === 'jvm' ? SYMBOLS.jvm : language.style === 'c' && !['sol', 'proto'].includes(extension) ? SYMBOLS.c : SYMBOLS.types)

const ENTRY: Record<string, RegExp> = {
  py: /^if[ \t]+__name__\s*==/m, java: /\bstatic\s+void\s+main\s*\(/, kt: /^(?:suspend[ \t]+)?fun[ \t]+main[ \t]*\(/m, scala: /\bdef\s+main\s*\(|\bextends\s+App\b/,
  cs: /\bstatic\s+(?:async\s+)?(?:void|int|Task(?:<int>)?)\s+Main\s*\(/, swift: /^@main\b/m, zig: /^pub fn main\b/m, hs: /^main[ \t]*::/m,
}
const C_MAIN = /^(?:[\w \t]*\b(?:int|void)\s+)main\s*\(/m
const STARTS = /(^|\/)(manage|__main__|wsgi|asgi)\.py$|(^|\/)Program\.cs$|(^|\/)main\.(swift|lua)$|^(public\/)?index\.php$|(^|\/)(lib\/main|bin\/[^/]+)\.dart$/

/** Web routes, as [pattern, group of the path, group of the method]. The path must be a literal. */
const ROUTES: Record<string, [RegExp, number, number][]> = {
  py: [[/^[ \t]*@\w+(?:\.\w+)?\.(route|get|post|put|patch|delete|websocket)\(\s*["'](\/[^"'\n]*)["']/gm, 2, 1]],
  go: [[/\.(GET|POST|PUT|PATCH|DELETE|Get|Post|Put|Patch|Delete|HandleFunc|Handle)\(\s*"((?:[A-Z]+ )?\/[^"\s]*)"/g, 2, 1]],
  jvm: [[/@(Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"\n]*)"/g, 2, 1]],
  cs: [[/\[Http(Get|Post|Put|Patch|Delete)\("([^"\n]*)"/g, 2, 1], [/\.Map(Get|Post|Put|Patch|Delete)\(\s*"(\/[^"\n]*)"/g, 2, 1]],
  php: [[/\bRoute::(get|post|put|patch|delete|any)\(\s*["']([^"'\n]*)["']/g, 2, 1], [/\$\w+->(get|post|put|patch|delete)\(\s*["'](\/[^"'\n]*)["']/g, 2, 1]],
  rb: [[/^[ \t]*(get|post|put|patch|delete)[ \t]+["'](\/[^"'\n]*)["']/gm, 2, 1]],
}

/** Imports that name a file. `hard` ones run in order, so a loop between them can break. */
const PATHS: Record<string, { pattern: RegExp; hard?: boolean; dots?: boolean; extensions?: string[]; index?: string }> = {
  c: { pattern: /^[ \t]*#[ \t]*(?:include|import)[ \t]*[<"]([^>"\n]+)[>"]/gm },
  lua: { pattern: /\brequire[ \t]*\(?[ \t]*["']([\w./-]+)["']/g, hard: true, dots: true, extensions: ['.lua'], index: 'init.lua' },
  zig: { pattern: /@import\("([^"\n]+\.zig)"\)/g },
  sol: { pattern: /\bimport\s+(?:[^"';]{0,500}?\bfrom\s+)?["']([^"'\n]+)["']/g },
  proto: { pattern: /^[ \t]*import[ \t]+(?:public[ \t]+|weak[ \t]+)?"([^"\n]+)"/gm },
  gd: { pattern: /\b(?:preload|load|extends)[ \t]*\(?[ \t]*"(?:res:\/\/)?([^"\n]+)"/g },
  sh: { pattern: /^[ \t]*(?:source|\.)[ \t]+["']?([^\s"';]+(?:"\/[^\s"';]+)?)/gm, hard: true },
  bash: { pattern: /^[ \t]*(?:source|\.)[ \t]+["']?([^\s"';]+(?:"\/[^\s"';]+)?)/gm, hard: true },
  rb: { pattern: /\brequire(?:_relative)?[ \t]*\(?[ \t]*["']([^"'\n]+)["']/g, hard: true, extensions: ['.rb'] },
  php: { pattern: /\b(?:require|include)(?:_once)?\b[^;"'\n]{0,80}["']([^"'\n]+\.php)["']/g },
  dart: { pattern: /^[ \t]*(?:import|export|part)[ \t]+["']([^"'\n]+)["']/gm },
  hs: { pattern: /^import[ \t]+(?:qualified[ \t]+)?([A-Z][\w.]*)/gm, dots: true, extensions: ['.hs'] },
}

/**
 * Reads the languages other than JavaScript. Links are found in source text, by the rules each language
 * uses to locate files, or by type name where files don't have to import each other.
 */
export function createLanguageReader(sources: Source[]) {
  const known = new Set(sources.map((file) => file.path))
  const masked = new Map<string, string>()
  for (const { path, content } of sources) { const style = languageOf(path)?.style; if (style && style !== 'rust') masked.set(path, mask(content, style)) }
  const rust = rustReader(sources)

  const byName = new Map<string, string[]>()
  for (const path of known) { const list = byName.get(baseOf(path)); if (list) list.push(path); else byName.set(baseOf(path), [path]) }
  /** Files ending in `target`. When several do, the one sharing the most folders with `from` wins, unless that ties. */
  const closest = (from: string, target: string) => {
    const clean = target.replace(/^(\.{0,2}\/)+/, '')
    const found = (byName.get(baseOf(clean)) ?? []).filter((path) => path === clean || path.endsWith(`/${clean}`))
    if (found.length < 2) return found[0]
    const shared = (path: string) => { const a = path.split('/'), b = from.split('/'); let count = 0; while (count < a.length && a[count] === b[count]) count++; return count }
    const ranked = found.map((path) => ({ path, score: shared(path) })).sort((a, b) => b.score - a.score)
    return ranked[0].score > ranked[1].score ? ranked[0].path : undefined
  }

  // Types by name, for languages where using a type is enough to depend on its file.
  const declared = new Map<string, string[]>()
  for (const [path, text] of masked) {
    const family = languageOf(path)!.family
    if (!family) continue
    const depth = family === 'cs' || family === 'ruby' ? 8 : 0
    for (const match of text.matchAll(TYPES)) if (match[1].length <= depth) { const key = `${family}:${match[3]}`; const list = declared.get(key); if (!list) declared.set(key, [path]); else if (!list.includes(path)) list.push(path) }
  }
  const typeLinks = (path: string, text: string, family: string) => {
    const found: string[] = []
    // C# methods are capitalised too, so a name being called or assigned only counts after `new` or inside an attribute.
    for (const name of new Set(text.match(family === 'cs' ? /(?<![.\w])[A-Z]\w*\b(?!\s*(?:\(|=[^>=]))|(?<=\bnew\s+|\[)[A-Z]\w*/g : /\b[A-Z]\w*/g))) {
      const all = declared.get(`${family}:${name}`)
      if (!all || all.includes(path)) continue
      // With several candidates, trust the file named after the type, then one in the same folder.
      const plain = name.toLowerCase()
      const named = all.length > 1 ? all.filter((item) => stemOf(item).replace(/_/g, '').toLowerCase() === plain) : all
      const near = named.length > 1 ? named.filter((item) => folderOf(item) === folderOf(path)) : named
      if (near.length === 1) found.push(near[0])
    }
    return found
  }

  const goModules = sources.filter((file) => /(^|\/)go\.mod$/.test(file.path)).flatMap(({ path, content }) => { const name = /^module\s+(\S+)/m.exec(content)?.[1]; return name ? [{ name, dir: folderOf(path) }] : [] }).sort((a, b) => b.name.length - a.name.length)
  const goPackages = new Map<string, { files: string[]; name: string; functions: Map<string, string>; types: Map<string, string>; other: Map<string, string> }>()
  for (const [path, text] of masked) {
    if (!path.endsWith('.go')) continue
    const dir = folderOf(path)
    let entry = goPackages.get(dir)
    if (!entry) goPackages.set(dir, entry = { files: [], name: '', functions: new Map(), types: new Map(), other: new Map() })
    entry.files.push(path)
    if (path.endsWith('_test.go')) continue
    entry.name ||= /^package\s+(\w+)/m.exec(text)?.[1] ?? ''
    for (const match of text.matchAll(/^(func|type|var|const)[ \t]+(\w+)/gm)) (match[1] === 'func' ? entry.functions : match[1] === 'type' ? entry.types : entry.other).set(match[2], path)
    for (const block of text.matchAll(/^(var|const|type)[ \t]*\(([\s\S]*?)^\)/gm)) for (const item of block[2].matchAll(/^\t(\w+)/gm)) (block[1] === 'type' ? entry.types : entry.other).set(item[1], path)
  }
  const goLinks = (path: string, text: string, content: string) => {
    const found: string[] = [], imports: string[] = []
    const own = goPackages.get(folderOf(path))!
    // Files in one package share names without importing each other.
    for (const [, name] of text.matchAll(/(?<![.\w])(\w+)\(/g)) { const file = own.functions.get(name); if (file && name !== 'main' && name !== 'init') found.push(file) }
    for (const [, sign, name, brace] of text.matchAll(/([*\]&]?)(?<![.\w])(\w+)\b(\{?)/g)) if (sign || brace || /^[A-Z]/.test(name)) { const file = own.types.get(name); if (file) found.push(file) }
    const lines = [...content.matchAll(/^import[ \t]+([\w.]+[ \t]+)?"([^"\n]+)"/gm), ...[...content.matchAll(/^import[ \t]*\(([\s\S]*?)^\)/gm)].flatMap((block) => [...block[1].matchAll(/^[ \t]*([\w.]+[ \t]+)?"([^"\n]+)"/gm)])]
    for (const [, alias, target] of lines) {
      imports.push(target)
      const module = goModules.find(({ name }) => target === name || target.startsWith(`${name}/`))
      const dir = module && join(module.dir, target.slice(module.name.length))
      const entry = dir === undefined ? undefined : goPackages.get(dir)
      if (!entry) continue
      const name = alias?.trim() || entry.name
      const used = new Set<string>()
      if (/^\w+$/.test(name) && name !== '_') for (const [, item] of text.matchAll(new RegExp(`(?<![.\\w])${name}\\.([A-Z]\\w*)`, 'g'))) { const file = entry.types.get(item) ?? entry.functions.get(item) ?? entry.other.get(item); if (file) used.add(file) }
      found.push(...used.size ? used : entry.files.filter((file) => !file.endsWith('_test.go')).slice(0, 1))
    }
    return { found, imports }
  }

  const pythonRoots = [...new Set(['', 'src', ...sources.filter((file) => /(^|\/)(pyproject\.toml|setup\.(py|cfg)|requirements[\w-]*\.txt|manage\.py)$/.test(file.path)).flatMap((file) => { const dir = folderOf(file.path); return [dir, join(dir, 'src')!] })])]
  const pythonFile = (target: string | undefined) => target === undefined ? undefined : [`${target}.py`, `${target}/__init__.py`, `${target}.pyi`].find((item) => known.has(item))
  const pythonLinks = (path: string, text: string) => {
    const found: { to: string; soft: boolean }[] = [], imports: string[] = [], unresolved: string[] = []
    const folder = folderOf(path)
    // A folder with __init__.py is a package, and its files don't see each other by bare name.
    const bases = [...known.has(folder ? `${folder}/__init__.py` : '__init__.py') ? [] : [folder], ...pythonRoots]
    const absolute = (name: string) => { for (const base of bases) { const file = pythonFile(join(base, name.replace(/\./g, '/'))); if (file) return file } return undefined }
    const guard = [...text.matchAll(/^if[ \t]+(?:\w+\.)?TYPE_CHECKING[ \t]*:[^\n]*((?:\n(?:[ \t][^\n]*)?)*)/gm)].map((match) => [match.index, match.index + match[0].length])
    for (const match of text.matchAll(/^([ \t]*)(?:from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]*(\([^()]{0,8000}\)|[^\n]+)|import[ \t]+([^\n]+))/gm)) {
      // Imports inside a function, or only for type checking, don't run while files load.
      const soft = match[1].length > 0 || guard.some(([start, end]) => match.index >= start && match.index < end)
      if (match[5]) { for (const item of match[5].split(',')) { const name = item.trim().split(/\s/)[0]; if (!/^[\w.]+$/.test(name)) continue; imports.push(name); const file = absolute(name); if (file) found.push({ to: file, soft }) } continue }
      const names = match[4].replace(/[()\\]/g, ' ').split(',').map((item) => item.trim().split(/\s/)[0]).filter((item) => /^\w+$/.test(item))
      const label = `${match[2]}${match[3]}`
      if (!label) continue
      imports.push(label)
      let home: string | undefined
      if (match[2]) {
        home = join(folder, '../'.repeat(match[2].length - 1) + match[3].replace(/\./g, '/'))
        const files = [pythonFile(home), ...names.map((name) => home === undefined ? undefined : pythonFile(`${home ? `${home}/` : ''}${name}`))]
        const inner = files.slice(1).filter((file): file is string => Boolean(file))
        if (inner.length) for (const file of inner) found.push({ to: file, soft })
        if (files[0] && inner.length < Math.max(1, names.length)) found.push({ to: files[0], soft })
        if (!files[0] && !inner.length && match[3]) unresolved.push(label)
        continue
      }
      const own = absolute(match[3])
      const inner = names.map((name) => absolute(`${match[3]}.${name}`)).filter((file): file is string => Boolean(file))
      for (const file of inner) found.push({ to: file, soft })
      if (own && inner.length < Math.max(1, names.length)) found.push({ to: own, soft })
    }
    return { found, imports, unresolved }
  }

  const dartPackages = sources.filter((file) => /(^|\/)pubspec\.yaml$/.test(file.path)).flatMap(({ path, content }) => { const name = /^name:\s*["']?(\w+)/m.exec(content)?.[1]; return name ? [{ name, dir: folderOf(path) }] : [] })
  const pathLinks = (path: string, text: string, content: string, extension: string) => {
    const rule = PATHS[extension] ?? (languageOf(path)!.style === 'c' ? PATHS.c : undefined)
    const found: { to: string; soft: boolean }[] = [], imports: string[] = [], unresolved: string[] = []
    if (!rule) return { found, imports, unresolved }
    for (const match of content.matchAll(rule.pattern)) {
      // The keyword is blank in the masked text when it sits inside a comment or a string.
      const start = match.index + match[0].search(/\S/)
      if (text[start] === ' ') continue
      const raw = match[1]
      imports.push(raw)
      let target = rule.dots ? raw.replace(/\./g, '/') : raw
      let file: string | undefined, sure = false
      if (extension === 'dart') {
        if (raw.startsWith('dart:')) continue
        const own = /^package:(\w+)\/(.+)$/.exec(raw)
        const home = own && dartPackages.find((item) => item.name === own[1])
        if (own && !home) continue
        file = [own ? join(home!.dir, `lib/${own[2]}`) : join(folderOf(path), raw)].find((item) => item !== undefined && known.has(item))
        sure = !/\.(g|freezed|gr|config|mocks|pb\w*)\.dart$/.test(raw)
      } else {
        // Shell scripts often build the folder from a variable, so only the fixed end is useful.
        if (/^(ba)?sh$/.test(extension)) target = raw.replace(/^.*[)}"]\/|^\$\w+\//, '').replace(/"/g, '')
        if (target.includes('$')) continue
        const relative = join(folderOf(path), target)
        const options = (base: string) => [base, ...(rule.extensions ?? []).map((item) => base + item), ...rule.index ? [`${base}/${rule.index}`] : []]
        file = (relative === undefined ? [] : options(relative)).find((item) => known.has(item)) ?? options(target).map((item) => closest(path, item)).find(Boolean)
        sure = extension === 'zig' || /^\.\.?\//.test(raw) && extension === 'sol' || match[0].includes('require_relative')
      }
      if (file) found.push({ to: file, soft: !rule.hard })
      else if (sure) unresolved.push(raw)
    }
    return { found, imports, unresolved }
  }

  return (path: string, content: string): Reading | undefined => {
    const language = languageOf(path)
    const extension = extensionOf(path)
    if (!language?.style) return undefined
    if (extension === 'rs') return rust.read(path, content)
    const text = masked.get(path)!
    const key = language.family === 'jvm' ? 'jvm' : extension
    const { found, imports, unresolved } = extension === 'go' ? (() => { const go = goLinks(path, text, content); return { found: go.found.map((to) => ({ to, soft: true })), imports: go.imports, unresolved: [] } })() : key.startsWith('py') ? pythonLinks(path, text) : pathLinks(path, text, content, extension)
    if (language.family) {
      found.push(...typeLinks(path, text, language.family).map((to) => ({ to, soft: true })))
      for (const match of text.matchAll(/^(?:import(?:[ \t]+static)?|using|use)[ \t]+([\w.\\]+)/gm)) imports.push(match[1])
    }
    const symbols = symbolRules(extension === 'pyi' ? 'py' : extension, language).flatMap(([pattern, name, kind]) => [...text.matchAll(pattern)].map((match) => ({ name: match[name], index: match.index, kind: typeof kind === 'number' ? match[kind].replace(/^async\s+/, '').replace(/^(def|func)$/, 'function') : kind })))
    const routes = (ROUTES[key] ?? []).flatMap(([pattern, target, method]) => [...content.matchAll(pattern)].filter((match) => text[match.index + match[0].search(/\S/)] !== ' ').map((match) => { const parts = /^([A-Z]+) (\/.*)$/.exec(match[target]); return { path: parts?.[2] ?? (match[target].startsWith('/') ? match[target] : `/${match[target]}`), method: parts?.[1] ?? match[method] } }))
    if (/(^|\/)urls\.py$/.test(path)) for (const match of content.matchAll(/\b(?:re_)?path\(\s*r?["']([^"'\n]*)["']/g)) if (text[match.index] !== ' ') routes.push({ path: `/${match[1]}`, method: '' })
    const entry = STARTS.test(path) || (ENTRY[extension]?.test(text) ?? false) || (language.style === 'c' && C_MAIN.test(text)) || (extension === 'go' && /^package main\b/m.test(text) && /^func main\(/m.test(text))
    return { links: found, imports, unresolved, symbols, routes, entry }
  }
}
