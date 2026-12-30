import { createLanguageReader, languageOf } from './languages.ts'

export type RepoFile = {
  path: string
  content: string
  lines: number
  imports: string[]
  dependencies: string[]
  /** Imports that look local but match no file in the project. */
  unresolved: string[]
  symbols: { name: string; line: number; kind: string }[]
  role: string
  /** Set when the file is listed without its text. */
  note?: string
}

export type RepoRoute = { path: string; file: string; kind: string }
export type RepoModel = {
  name: string
  files: RepoFile[]
  routes: RepoRoute[]
  scripts: { name: string; command: string }[]
  /** `typeOnly` links disappear when TypeScript compiles, so they cannot cause load-order problems. */
  edges: { from: string; to: string; typeOnly?: boolean }[]
  entrypoints: string[]
  tests: string[]
  /** Files that a package manifest, a config file, or a framework loads by path rather than by import. */
  loaded: string[]
  analyzedAt: string
  source: 'demo' | 'local'
}

type Manifest = { name?: unknown; main?: unknown; module?: unknown; source?: unknown; bin?: unknown; imports?: unknown; exports?: unknown; scripts?: Record<string, unknown>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
type Config = { extends?: unknown; compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }
/** `certain` aliases can only mean a project file, so one that matches nothing is a broken import. */
type Alias = { prefix: string; suffix: string; exact: boolean; targets: string[]; certain: boolean }
type AliasScope = { dir: string; base?: string; paths: Alias[] }
type FoundImport = { specifier: string; typeOnly?: boolean; style?: boolean; optional?: boolean }
type Resolution = { file?: string; local: boolean }

const CODE = /\.([cm]?[jt]s|[jt]sx)$/i
const COMPONENT = /\.(vue|svelte|astro)$/i
const EMBEDDED = /\.(vue|svelte|astro|mdx|html)$/i
const STYLE = /\.(css|scss|sass|less)$/i
const GRAPHICS = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|psd|ai|sketch|fig|icns|svg)$/i
const MEDIA = /\.(mp[34]|m4a|webm|wav|ogg|flac|mov|avi|mkv|woff2?|ttf|otf|eot|glb|gltf|fbx|obj|stl|blend|hdr|exr)$/i
/** Formats with no text to show. They are listed, but never read. */
const BINARY = /\.(zip|gz|tgz|bz2|xz|7z|rar|tar|jar|war|class|exe|dll|so|dylib|a|o|obj|lib|pdb|wasm|node|bin|dat|db|sqlite3?|pdf|docx?|xlsx?|pptx?|pyc|pyd|whl|nupkg|apk|ipa|aab|keystore|jks|pack|idx|parquet|npy|npz|pt|onnx|h5|pkl)$/i
/** Files that usually hold secrets. They are listed, but never opened, shown, or stored. */
const SECRET = /(^|\/)\.env(\.(?!example|sample|template)[^/]*)?$|\.(pem|key|p12|pfx|ppk)$|(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|\.pypirc|credentials)$/i
const JUNK = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i
const GENERATED = /(^|\/)((package-lock|npm-shrinkwrap)\.json|[^/]+\.lockb?|pnpm-lock\.yaml|go\.sum)$|\.min\.(js|css)$|\.map$/i
/** `build`, `dist`, `vendor` and `coverage` hold generated or downloaded files, except inside a source folder, where they are ordinary names. */
const IGNORED = /(^|\/)(node_modules|\.git|\.next|\.nuxt|\.output|\.svelte-kit|\.astro|\.angular|\.vercel|\.netlify|\.cache|\.yarn|bower_components|storybook-static|\.turbo|__MACOSX|\.?venv|site-packages|__pycache__|\.tox|\.mypy_cache|\.pytest_cache|\.gradle|\.idea|\.vs|\.dart_tool|\.build|Pods|DerivedData|cmake-build-[^/]+|(?:bin|obj)\/(?:Debug|Release)|target\/(?:[^/]+\/)?(?:debug|release|doc)|(?<!(?:^|\/)src\/(?:.*\/)?)(?:build|dist|vendor|coverage))(\/|$)/
const JS_TEST = /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|tests?)\/.*\.[cm]?[jt]sx?$/i
const OTHER_TEST = /(^|\/)(test_[^/]+|[^/]+_test|conftest)\.pyi?$|_test\.(go|dart|rb|exs|cc|cpp|c|lua)$|_spec\.(rb|lua)$|(Tests?|IT|Spec)\.(java|kts?|scala|cs|swift|php|groovy)$|(^|\/)tests?\.rs$|_tests?\.rs$/
const TEST_FOLDER = /(^|\/)(tests?|spec|androidTest)\//i
const isTest = (path: string) => JS_TEST.test(path) || Boolean(languageOf(path)) && (OTHER_TEST.test(path) || TEST_FOLDER.test(path))
const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mts', '.cts', '.mjs', '.cjs', '.json', '.vue', '.svelte', '.astro', '.css', '.scss', '.sass', '.less', '.mdx', '.md']
const MAX_CHARS = 600_000

export const isCode = (path: string) => CODE.test(path) || COMPONENT.test(path)
export const isIgnored = (path: string) => IGNORED.test(path)
/** Code in any language, as opposed to documents, data, and media. */
export const isSource = (path: string) => isCode(path) || Boolean(languageOf(path)) || /\.html$/i.test(path)
export const isMappable = (path: string) => !IGNORED.test(path) && !JUNK.test(path)
/** Why a file is listed without its text, if it is. */
export function unreadReason(path: string, size: number) {
  if (SECRET.test(path)) return 'This kind of file often holds passwords or keys, so RepoAtlas doesn’t open it.'
  if (GENERATED.test(path)) return 'This file is written by a tool, so its text isn’t loaded.'
  if (BINARY.test(path) || MEDIA.test(path) || (GRAPHICS.test(path) && !/\.svg$/i.test(path))) return 'This isn’t a text file, so there is nothing to preview.'
  return size > MAX_CHARS ? 'This file is too large to preview.' : undefined
}
/** The manifest closest to the project root, so a monorepo reports its own name and scripts. */
export const rootManifest = <T extends { path: string }>(files: T[]) => files.filter((file) => /(^|\/)package\.json$/i.test(file.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0]

export function analyzeRepository(input: { path: string; content: string; note?: string }[], name: string, source: 'demo' | 'local' = 'local'): RepoModel {
  const sources = input
    .map((file) => { const path = cleanPath(file.path); const note = file.note ?? unreadReason(path, file.content.length); return { path, note, content: note ? '' : file.content } })
    .filter((file) => isMappable(file.path))
    .sort((a, b) => a.path.localeCompare(b.path))
  const manifests = sources.filter((file) => /(^|\/)package\.json$/i.test(file.path)).map((file) => ({ dir: folderOf(file.path), data: parseJson<Manifest>(file.content) ?? {} }))
  const root = rootManifest(sources)
  const rootData = (root && parseJson<Manifest>(root.content)) ?? {}
  const uses = (name: string) => manifests.some(({ data }) => data.dependencies?.[name] ?? data.devDependencies?.[name])
  const frameworks = { next: uses('next'), nuxt: uses('nuxt'), astro: uses('astro'), svelteKit: uses('@sveltejs/kit') }
  const resolve = createResolver(sources, manifests)
  const readLanguage = createLanguageReader(sources)
  const runnable = new Set<string>()

  const routes: RepoRoute[] = []
  const pageScripts = new Set<string>()
  const links = new Map<string, Map<string, boolean>>()
  const allPaths = sources.map((file) => file.path)
  const files: RepoFile[] = sources.map(({ path, content, note }) => {
    const other = readLanguage(path, content)
    const scripted = CODE.test(path) || EMBEDDED.test(path)
    const code = scripted ? maskSource(embeddedScript(path, content)) : ''
    const found: FoundImport[] = [...(scripted ? codeImports(code) : []), ...(STYLE.test(path) ? styleImports(content) : []), ...(EMBEDDED.test(path) ? markupImports(path, content) : [])]
    const resolved = found.map((item) => ({ ...item, ...resolve(path, item.specifier, item.style) }))
    const route = fileRoute(path, frameworks)
    if (route) routes.push(route)
    if (scripted && !isTest(path)) routes.push(...routerRoutes(path, code, (specifier) => resolve(path, specifier).file), ...serverRoutes(path, code))
    const targets = new Map<string, boolean>()
    const link = (target: string | undefined, typeOnly = false) => { if (target && target !== path) targets.set(target, typeOnly && (targets.get(target) ?? true)) }
    for (const item of resolved) { link(item.file, item.typeOnly); if (item.file && /\.html$/i.test(path) && isCode(item.file)) pageScripts.add(item.file) }
    if (scripted) for (const pattern of globImports(path, code)) for (const target of allPaths) if (pattern.test(target)) link(target)
    for (const { to, soft } of other?.links ?? []) link(to, soft)
    if (other?.entry && !isTest(path)) runnable.add(path)
    if (other && !isTest(path)) for (const item of other.routes) routes.push({ path: item.path, file: path, kind: /^(get|post|put|patch|delete)$/i.test(item.method) ? `${item.method.toUpperCase()} endpoint` : 'Endpoint' })
    links.set(path, targets)
    const imports = [...new Set([...found.map((item) => item.specifier), ...(other?.imports ?? [])])]
    return {
      path, content, imports, lines: note ? 0 : content.split(/\r?\n/).length, ...(note && { note }),
      dependencies: [...targets.keys()],
      unresolved: [...new Set(resolved.filter(({ file, local, optional }) => local && !file && !optional).map(({ specifier }) => specifier)), ...new Set(other?.unresolved)],
      symbols: other ? withLines(content, [...new Map(other.symbols.map((item) => [item.name, item])).values()]) : scripted && !/\.html$/i.test(path) ? codeExports(code) : [],
      role: inferRole(path),
    }
  })

  const uniqueRoutes = [...new Map(routes.map((route) => [`${route.path}|${route.file}|${route.kind}`, route])).values()].sort((a, b) => a.path.localeCompare(b.path))
  const { listed, started } = manifestFiles(sources, manifests)
  const starts = new Set([...pageScripts, ...started])
  return {
    name: name || (typeof rootData.name === 'string' && rootData.name) || 'Local repository',
    files, routes: uniqueRoutes,
    scripts: Object.entries(rootData.scripts ?? {}).flatMap(([script, command]) => typeof command === 'string' ? [{ name: script, command }] : []),
    edges: files.flatMap((file) => [...links.get(file.path)!].map(([to, typeOnly]) => typeOnly ? { from: file.path, to, typeOnly } : { from: file.path, to })),
    entrypoints: files.filter((file) => !file.note && (isEntrypoint(file.path, frameworks.nuxt) || starts.has(file.path) || runnable.has(file.path))).map((file) => file.path).slice(0, 12),
    tests: files.filter((file) => isTest(file.path)).map((file) => file.path),
    loaded: allPaths.filter((path) => listed.has(path) || starts.has(path) || runnable.has(path) || /(^|\/)(examples|benches)\/.*\.rs$|(^|\/)build\.rs$/.test(path) || isFrameworkFile(path, frameworks)),
    analyzedAt: new Date().toISOString(), source,
  }
}

function cleanPath(path: string) { return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '') }
function folderOf(path: string) { return path.slice(0, Math.max(0, path.lastIndexOf('/'))) }

/** Joins and normalises a path. Returns undefined when it climbs out of the project. */
function joinPath(folder: string, relative: string) {
  const output: string[] = []
  for (const segment of `${folder}/${relative}`.split('/')) {
    if (!segment || segment === '.') continue
    if (segment !== '..') output.push(segment)
    else if (!output.length) return undefined
    else output.pop()
  }
  return output.join('/')
}

/** Reads JSON, and the comments and trailing commas that tsconfig files allow. */
function parseJson<T>(text: string): T | undefined {
  try { return JSON.parse(text) as T } catch { /* fall through to the lenient pass */ }
  try {
    const plain = text.replace(/^\uFEFF/, '').replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, (_, string) => string ?? '')
    return JSON.parse(plain.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string) => string ?? '')) as T
  } catch { return undefined }
}

/**
 * Blanks everything that can hold text resembling an import: comments, template literals,
 * regular expressions, and quoted prose. Length and line breaks are kept, so offsets still match.
 */
export function maskSource(source: string) {
  const output = source.split('')
  const blank = (from: number, to: number) => { for (let at = from; at < to; at++) if (output[at] !== '\n') output[at] = ' ' }
  const templates: number[] = []
  let braces = 0
  let previous = ''
  let index = 0

  // Reads template text from `from` up to its closing backtick or next `${`.
  const template = (from: number) => {
    let at = from
    while (at < source.length) {
      if (source[at] === '\\') at += 2
      else if (source[at] === '`') { blank(from, at); previous = '`'; return at + 1 }
      else if (source[at] === '$' && source[at + 1] === '{') { blank(from, at + 2); templates.push(braces); previous = '{'; return at + 2 }
      else at++
    }
    return from
  }

  while (index < source.length) {
    const char = source[index]
    const next = source[index + 1]
    if (char === '/' && next === '/' && source[index - 1] !== ':') {
      const end = source.indexOf('\n', index)
      blank(index, end < 0 ? source.length : end); index = end < 0 ? source.length : end
    } else if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2)
      blank(index, end < 0 ? source.length : end + 2); index = end < 0 ? source.length : end + 2
    } else if (char === '/' && (previous === '' || '(,=:[!&|?{;+*%~^'.includes(previous))) {
      const literal = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//.exec(source.slice(index, index + 2000))
      if (literal) { blank(index, index + literal[0].length); index += literal[0].length; previous = '/' } else { previous = char; index++ }
    } else if (char === '"' || char === "'") {
      let end = index + 1
      while (end < source.length && source[end] !== char && source[end] !== '\n') end += source[end] === '\\' ? 2 : 1
      // An unclosed quote is an apostrophe in JSX text, not a string.
      if (source[end] !== char) { index++; continue }
      if (/\s/.test(source.slice(index + 1, end))) blank(index + 1, end)
      index = end + 1; previous = char
    } else if (char === '`') index = template(index + 1)
    else if (char === '}' && templates[templates.length - 1] === braces) { templates.pop(); output[index] = ' '; index = template(index + 1) }
    else {
      if (char === '{') braces++
      if (char === '}') braces--
      if (!/\s/.test(char)) previous = char
      index++
    }
  }
  return output.join('')
}

/** Blanks everything outside the script blocks of a component, page, or MDX file. Offsets still match the file. */
function embeddedScript(path: string, content: string) {
  if (CODE.test(path)) return content
  const kept: [number, number][] = []
  if (/\.mdx$/i.test(path)) {
    // MDX imports start a line. Indented or fenced ones are examples.
    let at = 0, fenced = false, open = false
    for (const line of content.split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
      open = !fenced && (open ? line.trim() !== '' : /^(import|export)\s/.test(line))
      if (open) kept.push([at, at + line.length])
      at += line.length + 1
    }
  } else {
    const frontmatter = /\.astro$/i.test(path) ? /^\s*---[^\n]*\n/.exec(content) : null
    if (frontmatter) { const end = content.indexOf('\n---', frontmatter[0].length - 1); if (end > 0) kept.push([frontmatter[0].length, Math.max(end, frontmatter[0].length)]) }
    for (const block of markupBlocks(withoutMarkupComments(content), 'script')) if (!/\btype\s*=\s*["']?(application\/(ld\+)?json|importmap|text\/(template|x-))/i.test(block.attributes)) kept.push([block.start, block.end])
  }
  const blank = (from: number, to: number) => content.slice(from, to).replace(/[^\n]/g, ' ')
  let output = '', cursor = 0
  for (const [start, end] of kept.sort((a, b) => a[0] - b[0])) { if (start < cursor) continue; output += blank(cursor, start) + content.slice(start, end); cursor = end }
  return output + blank(cursor, content.length)
}

function withoutMarkupComments(content: string) {
  let output = '', cursor = 0
  for (let start = content.indexOf('<!--'); start >= 0; start = content.indexOf('<!--', cursor)) {
    const close = content.indexOf('-->', start + 4)
    if (close < 0) break
    output += content.slice(cursor, start) + content.slice(start, close + 3).replace(/[^\n]/g, ' ')
    cursor = close + 3
  }
  return output + content.slice(cursor)
}

function markupBlocks(content: string, tag: 'script' | 'style') {
  const blocks: { attributes: string; start: number; end: number }[] = []
  const opening = new RegExp(`<${tag}\\b([^>]{0,2000})>`, 'gi')
  const closing = new RegExp(`</${tag}`, 'gi')
  for (let match = opening.exec(content); match; match = opening.exec(content)) {
    const start = match.index + match[0].length
    if (match[1].endsWith('/')) { blocks.push({ attributes: match[1], start, end: start }); continue }
    closing.lastIndex = start
    const close = closing.exec(content)
    if (!close) break
    blocks.push({ attributes: match[1], start, end: close.index })
    opening.lastIndex = close.index
  }
  return blocks
}

/** Files that markup loads through attributes, and stylesheets imported by component style blocks. */
function markupImports(path: string, content: string): FoundImport[] {
  if (/\.mdx$/i.test(path)) return []
  const markup = withoutMarkupComments(content)
  const source = (attributes: string) => attributes.match(/(?:^|\s)src\s*=\s*["']([^"'\s{}%<>]+)["']/i)?.[1]
  const page = /\.html$/i.test(path)
  const found: FoundImport[] = []
  // A page may load files that a build step creates, so a missing one is not reported.
  const add = (specifier: string | undefined, style: boolean) => { if (specifier && !/^([a-z][a-z\d+.-]*:|\/\/)/i.test(specifier)) found.push({ specifier: /^[./@~$]/.test(specifier) ? specifier : `./${specifier}`, style, optional: page }) }
  for (const block of markupBlocks(markup, 'script')) add(source(block.attributes), false)
  for (const block of markupBlocks(markup, 'style')) { add(source(block.attributes), true); found.push(...styleImports(markup.slice(block.start, block.end))) }
  if (page) for (const [tag] of markup.matchAll(/<link\b[^>]{0,2000}>/gi)) if (/\brel\s*=\s*["']?(stylesheet|modulepreload)/i.test(tag)) add(tag.match(/\shref\s*=\s*["']([^"'\s{}%<>]+)["']/i)?.[1], true)
  return found
}

function codeImports(code: string): FoundImport[] {
  const found = new Map<string, FoundImport>()
  const add = (specifier: string, typeOnly = false, optional = false) => {
    const item = found.get(specifier)
    if (!item) found.set(specifier, { specifier, typeOnly, optional })
    else { item.typeOnly &&= typeOnly; item.optional &&= optional }
  }
  for (const match of code.matchAll(/\b(?:import|export)\b([\w$\s,*]*(?:\{[^{}]*\}[\w$\s,*]*)?)\bfrom\s*["']([^"'\s]+)["']/g)) add(match[2], isTypeClause(match[1]))
  for (const match of code.matchAll(/\bimport\s*["']([^"'\s]+)["']/g)) add(match[1])
  for (const match of code.matchAll(/\b(?:import|require)\s*\(\s*["']([^"'\s]+)["']/g)) add(match[1])
  // Workers and assets located by URL may point at folders or files that are not mapped.
  for (const match of code.matchAll(/\bnew\s+URL\s*\(\s*["']([^"'\s]+\.\w+)["']\s*,\s*import\.meta\.url|\brequire\.resolve\s*\(\s*["']([^"'\s]+)["']/g)) add(match[1] ?? match[2], false, true)
  return [...found.values()]
}

/** `import type X`, `export type { X }`, or a list in which every name is marked `type`. */
function isTypeClause(clause: string) {
  if (/^\s*type\s+[\w${*]/.test(clause) && !/^\s*type\s+as\b/.test(clause)) return true
  const names = clause.match(/^\s*\{([^{}]*)\}\s*$/)?.[1].split(',').map((name) => name.trim()).filter(Boolean)
  return Boolean(names?.length && names.every((name) => /^type\s+[\w$]/.test(name)))
}

/** Vite's `import.meta.glob('./pages/*.tsx')`, as patterns to test project paths against. */
function globImports(path: string, code: string) {
  const patterns: RegExp[] = []
  for (const match of code.matchAll(/\bimport\.meta\.glob(?:Eager)?\s*(?:<[^()]{0,200}>)?\s*\(\s*(\[[^\]]{0,2000}\]|["'][^"'\n]+["'])/g)) for (const [, glob] of match[1].matchAll(/["']([^"'\s]+)["']/g)) {
    if (!/^[./]/.test(glob) || (glob.match(/\*/g)?.length ?? 0) > 6) continue
    const target = joinPath(glob.startsWith('/') ? '' : folderOf(path), glob)
    if (target === undefined) continue
    const body = target.split(/(\*\*\/|\*|\{[^{}]*\})/).map((part) => part === '**/' ? '(?:.*/)?' : part === '*' ? '[^/]*' : /^\{.*\}$/.test(part) ? `(?:${part.slice(1, -1).split(',').map(escapeRegExp).join('|')})` : escapeRegExp(part)).join('')
    patterns.push(new RegExp(`^${body}$`))
  }
  return patterns
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function styleImports(content: string): FoundImport[] {
  const code = content.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...new Set([...code.matchAll(/@(?:import|use|forward)\s+(?:\([^)]{0,100}\)\s*)?(?:url\(\s*)?["']?([^"'()\s;]+)/g)].map((match) => match[1]).filter((path) => !/^(https?:|\/\/|sass:)/.test(path)))].map((specifier) => ({ specifier, style: true }))
}

function codeExports(code: string) {
  const found = new Map<string, { name: string; index: number; kind: string }>()
  const add = (name: string, index: number, kind: string) => { if (!found.has(name)) found.set(name, { name, index, kind }) }
  for (const match of code.matchAll(/\bexport\s+(default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|enum|const|let|var)\b\s*\*?\s*([A-Za-z_$][\w$]*)?/g)) {
    if (match[3]) add(match[3], match.index, match[2] === 'interface' ? 'type' : match[2])
    else if (match[1]) add('default', match.index, match[2])
  }
  for (const match of code.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}(\s*from\b)?/g)) for (const part of match[1].split(',')) {
    const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()
    if (name && /^[\w$]+$/.test(name)) add(name, match.index, match[2] ? 're-export' : 'export')
  }
  for (const match of code.matchAll(/\bexport\s*\*\s*as\s+([\w$]+)/g)) add(match[1], match.index, 're-export')
  for (const match of code.matchAll(/\bexport\s+default\b(?!\s+(?:async\s+)?(?:abstract\s+)?(?:function|class|interface)\b)/g)) add('default', match.index, 'default')

  return withLines(code, [...found.values()])
}

/** Turns character offsets into line numbers. */
function withLines(text: string, items: { name: string; index: number; kind: string }[]) {
  let line = 1, cursor = 0
  return items.sort((a, b) => a.index - b.index).map(({ name, index, kind }) => {
    for (; cursor < index; cursor++) if (text[cursor] === '\n') line++
    return { name, line, kind }
  })
}

function inferRole(path: string) {
  if (isTest(path)) return 'Test'
  if (STYLE.test(path)) return 'Styles'
  if (/\.html$/i.test(path)) return 'Page'
  if (GRAPHICS.test(path) || MEDIA.test(path)) return 'Media'
  if (/\.(json[c5]?|ya?ml|toml|ini|cfg|conf|xml|plist|properties|gradle|cmake|lock|mod|sum|csproj|sln|props|targets|editorconfig)$|(^|\/)(\.[^/]+|Makefile|Dockerfile[^/]*|CMakeLists\.txt|Gemfile|Rakefile|Procfile|Justfile|gradlew|requirements[\w-]*\.txt)$/i.test(path) || /(^|\/)[\w.-]+\.config\.[cm]?[jt]s$/i.test(path)) return 'Config'
  if (/\.(txt|rst|adoc|org|tex)$|(^|\/)(LICENSE|LICENCE|COPYING|NOTICE|AUTHORS|CHANGELOG|README|CONTRIBUTING)[^/]*$/i.test(path)) return 'Docs'
  if (/\.mdx?$/i.test(path) && !/(^|\/)pages\//i.test(path)) return 'Docs'
  if (!isSource(path) && !/\.mdx?$/i.test(path)) return 'Other'
  if (/(^|\/)(routes?|pages?)\//i.test(path) || /(^|\/)(page|layout|route)\.[jt]sx?$/i.test(path)) return 'Route'
  if (/(^|\/)components?\//i.test(path)) return 'Component'
  if (/(^|\/)(hooks?|composables)\//i.test(path)) return 'Hook'
  if (/(^|\/)(api|server|services?)\//i.test(path)) return 'Service'
  if (/(^|\/)(types?|interfaces?)\/|\.d\.[cm]?ts$/i.test(path)) return 'Types'
  return COMPONENT.test(path) ? 'Component' : 'Module'
}

/** Nested index files are usually barrels, so `index` only counts at a package's root or its src folder. */
function isEntrypoint(path: string, nuxt: boolean) {
  if (isTest(path)) return false
  if (nuxt && /^(?:app\/)?app\.vue$/i.test(path)) return true
  return /(^|\/)(main|app|server|cli)\.([cm]?[jt]s|[jt]sx)$/i.test(path) || /^(?:(?:apps|packages)\/[^/]+\/)?(?:src\/)?index\.([cm]?[jt]s|[jt]sx)$/i.test(path)
}

type Frameworks = { next: boolean; nuxt: boolean; astro: boolean; svelteKit: boolean }

/** Files a framework finds by name or folder, so nothing in the project has to import them. */
function isFrameworkFile(path: string, frameworks: Frameworks) {
  return (frameworks.svelteKit && /(^|\/)src\/(routes\/(.*\/)?\+[^/]+|hooks(\.(server|client))?\.[jt]s|params\/[^/]+|app\.html)$/i.test(path))
    || (frameworks.nuxt && /(^|\/)(components|composables|layouts|middleware|modules|pages|plugins|server|utils)\/|(^|\/)(app|error)\.vue$/i.test(path))
    || (frameworks.astro && /(^|\/)src\/(pages\/|content(\/|\.config|\/config)|middleware\.[jt]s$|actions\/index)/i.test(path))
}

/** Files named in a package manifest or a tool's config. `started` are the ones a package runs or exposes. */
function manifestFiles(sources: { path: string; content: string }[], manifests: { dir: string; data: Manifest }[]) {
  const known = new Set(sources.map((file) => file.path))
  const listed = new Set<string>(), started = new Set<string>()
  const locate = (dir: string, name: string) => {
    const target = joinPath(dir, name)
    if (!target) return undefined
    return [target, target.replace(/\.([cm]?)js$/i, '.$1ts'), ...['.js', '.ts', '.mjs', '.cjs'].map((extension) => target + extension)].find((item) => known.has(item) && isCode(item))
  }
  for (const file of sources) {
    if (!/\.config\.[cm]?[jt]s$|(^|\/)(package|project|angular|manifest|vercel|wrangler|\.[^/]+)\.json$/i.test(file.path) || file.content.length > 200_000) continue
    for (const [name] of file.content.matchAll(/[\w@$+\-[\]()./]+/g)) if (/[./]/.test(name) && name.length < 300) { const target = locate(folderOf(file.path), name); if (target) listed.add(target) }
  }
  for (const { dir, data } of manifests) for (const name of [data.main, data.module, data.source, ...strings(data.bin)]) if (typeof name === 'string') { const target = locate(dir, name); if (target) started.add(target) }
  return { listed, started }
}

/** Every string inside a manifest value, which may be a string, a list, or nested conditions. */
function strings(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return [value]
  return value && typeof value === 'object' && depth < 6 ? Object.values(value).flatMap((item) => strings(item, depth + 1)) : []
}

function fileRoute(path: string, frameworks: Frameworks): RepoRoute | undefined {
  if (isTest(path)) return undefined
  const clean = (route: string) => `/${route.split('/').filter((part) => part && !/^\(.+\)$/.test(part)).join('/')}`.replace(/\/index$/i, '') || '/'
  const svelte = frameworks.svelteKit ? path.match(/(?:^|\/)src\/routes\/(.*?)\+(page|server)(?:@[^./]*)?\.(?:svelte|[jt]s)$/i) : null
  if (svelte) return svelte[2].toLowerCase() === 'server' ? { path: clean(svelte[1]), file: path, kind: 'SvelteKit endpoint' } : /\.svelte$/i.test(path) ? { path: clean(svelte[1]), file: path, kind: 'SvelteKit' } : undefined
  const astro = frameworks.astro ? path.match(/(?:^|\/)src\/pages\/(.+)\.(?:astro|mdx?|html|[jt]s)$/i) : null
  if (astro) return /(^|\/)_/.test(astro[1]) ? undefined : { path: clean(astro[1]), file: path, kind: 'Astro' }
  const nuxt = frameworks.nuxt ? path.match(/(?:^|\/)pages\/(.+)\.vue$/i) : null
  if (nuxt) return { path: clean(nuxt[1]), file: path, kind: 'Nuxt' }
  const nitro = frameworks.nuxt ? path.match(/(?:^|\/)server\/(?:(api\/.+)|routes\/(.+))\.[jt]s$/i) : null
  if (nitro) return { path: clean((nitro[1] ?? nitro[2]).replace(/\.(get|post|put|patch|delete)$/i, '')), file: path, kind: 'Nuxt endpoint' }
  return nextRoute(path, frameworks.next)
}

/** Express-style handlers. A router's own path is shown, without the prefix it may be mounted under. */
function serverRoutes(path: string, code: string): RepoRoute[] {
  if (!/["'](express|fastify|hono|polka|restify|koa-router|@koa\/router)["']/.test(code)) return []
  return [...code.matchAll(/\b[\w$]{0,40}(?:app|router|server|fastify|routes?)\s*\.\s*(get|post|put|patch|delete|all)\s*\(\s*["'](\/[^"'\s]*)["']/gi)].map((match) => ({ path: match[2], file: path, kind: `${match[1].toUpperCase()} endpoint` }))
}

function nextRoute(path: string, usesNext: boolean): RepoRoute | undefined {
  const app = path.match(/(?:^|\/)app\/(?:(.+)\/)?(page|route)\.[jt]sx?$/i)
  if (app) {
    const segments = (app[1] ?? '').split('/').filter((part) => part && !/^\(.+\)$/.test(part) && !part.startsWith('@'))
    return { path: `/${segments.join('/')}`, file: path, kind: app[2].toLowerCase() === 'route' ? 'Route handler' : 'App Router' }
  }
  // A plain `pages/` folder is common outside Next.js, so file-based page routes need `next` in package.json.
  const page = usesNext ? path.match(/^(?:.*\/)?pages\/(.+)\.[jt]sx?$/i) : null
  if (page && !isTest(path) && !/(^|\/)_(app|document|error)$|\.d$/i.test(page[1])) return { path: `/${page[1].replace(/(^|\/)index$/i, '')}`, file: path, kind: 'Pages Router' }
  return undefined
}

function routerRoutes(path: string, code: string, resolve: (specifier: string) => string | undefined): RepoRoute[] {
  const files = [...code.matchAll(/\bcreate(?:Lazy)?FileRoute\s*\(\s*["']([^"'\s]+)["']/g)].map((match) => ({ path: match[1], file: path, kind: 'TanStack Router' }))
  if (files.length) return files
  const kind = /["']vue-router["']/.test(code) ? 'Vue Router' : /["']@angular\/router["']/.test(code) ? 'Angular' : 'React Router'
  const objects = kind !== 'React Router' || /\b(create(Browser|Hash|Memory)Router|useRoutes|RouteObject)\b/.test(code)
  if (!objects && !/<Route\b/.test(code)) return []

  const components = new Map<string, string>()
  for (const match of code.matchAll(/\bimport\s+(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["']/g)) {
    const target = resolve(match[3])
    if (!target) continue
    if (match[1]) components.set(match[1], target)
    for (const part of (match[2] ?? '').split(',')) { const name = part.trim().split(/\s+as\s+/).pop(); if (name) components.set(name, target) }
  }
  for (const match of code.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:React\s*\.\s*)?lazy\s*\([^;]*?\bimport\s*\(\s*["']([^"']+)["']/g)) { const target = resolve(match[2]); if (target) components.set(match[1], target) }
  for (const match of code.matchAll(/\b(?:function|const|class)\s+([A-Z][\w$]*)/g)) if (!components.has(match[1])) components.set(match[1], path)

  const routes: RepoRoute[] = []
  const join = (parent: string, child: string) => child.startsWith('/') ? child : `${parent.replace(/\/?\*?$/, '')}/${child}`.replace(/(.)\/$/, '$1')
  // Wrappers such as <RequireAuth><Home /></RequireAuth> are common, so prefer the innermost local component.
  const targetIn = (text: string) => [...text.matchAll(/<([A-Z][\w$]*)/g)].map((match) => components.get(match[1])).filter(Boolean).pop()
  const add = (route: string, file: string | undefined) => { if (file) routes.push({ path: route || '/', file, kind }) }

  const parents: string[] = []
  for (const match of code.matchAll(/<\/Route\s*>|<Route\b/g)) {
    if (match[0].startsWith('</')) { parents.pop(); continue }
    let end = match.index + match[0].length
    for (let depth = 0; end < code.length && !(depth === 0 && (code[end] === '>' || code[end] === '<')); end++) { if (code[end] === '{') depth++; else if (code[end] === '}') depth-- }
    const tag = code.slice(match.index, end)
    const own = tag.match(/\bpath\s*=\s*\{?\s*["']([^"']*)["']/)?.[1]
    const parent = parents[parents.length - 1] ?? ''
    const full = own === undefined ? parent : join(parent, own)
    const element = tag.match(/\belement\s*=\s*\{([\s\S]*)\}/)?.[1]
    const component = tag.match(/\b[cC]omponent\s*=\s*\{\s*([\w$]+)/)?.[1]
    if (own !== undefined || /\sindex\b/.test(tag)) add(full, element ? targetIn(element) : component ? components.get(component) : undefined)
    if (!tag.trimEnd().endsWith('/')) parents.push(full)
  }

  if (objects) {
    type Block = { start: number; end: number; parent?: Block; children: Block[]; path?: string }
    const blocks: Block[] = []
    const open: Block[] = []
    for (let at = 0; at < code.length; at++) {
      if (code[at] === '{') { const block: Block = { start: at, end: code.length, parent: open[open.length - 1], children: [] }; block.parent?.children.push(block); blocks.push(block); open.push(block) }
      else if (code[at] === '}') { const block = open.pop(); if (block) block.end = at }
    }
    for (const block of blocks) {
      // Look only at this object's own properties, not at nested child routes.
      const pieces: string[] = []
      let from = block.start + 1
      for (const child of block.children) { pieces.push(code.slice(from, child.start)); from = child.end + 1 }
      const own = pieces.concat(code.slice(from, block.end)).join('{}')
      let parent = block.parent
      while (parent && parent.path === undefined) parent = parent.parent
      const segment = own.match(/(?:^|[,\s])path\s*:\s*["']([^"']*)["']/)?.[1]
      const handler = own.match(/\belement\s*:\s*([\s\S]*)/)?.[1]
      const component = own.match(/\b[cC]omponent\s*:\s*([\w$]+)/)?.[1]
      const lazy = own.match(/\b(?:lazy|component|loadComponent)\s*:[^,]*?\bimport\s*\(\s*["']([^"']+)["']/)?.[1]
      if (segment !== undefined) block.path = join(parent?.path ?? '', segment)
      if (segment === undefined && !/\bindex\s*:\s*true\b/.test(own)) continue
      add(block.path ?? parent?.path ?? '/', handler ? targetIn(handler.split(/,\s*[\w$]+\s*:/)[0]) : component ? components.get(component) : lazy ? resolve(lazy) : undefined)
    }
  }
  return routes
}

function createResolver(sources: { path: string; content: string }[], manifests: { dir: string; data: Manifest }[]) {
  const known = new Set(sources.map((file) => file.path))
  const find = (target: string | undefined) => {
    if (target === undefined) return undefined
    // TypeScript projects using native ES modules import `./file.js` when the source is `file.ts`.
    const typed = target.replace(/\.([cm]?)js(x?)$/i, '.$1ts$2')
    const candidates = [target, typed, typed.replace(/\.ts$/, '.tsx'), ...EXTENSIONS.map((extension) => target + extension), ...EXTENSIONS.map((extension) => `${target ? `${target}/` : ''}index${extension}`)]
    return candidates.find((candidate) => known.has(candidate))
  }

  const configs = new Map(sources.filter((file) => /(^|\/)[jt]sconfig[\w.-]*\.json$/i.test(file.path)).map((file) => [file.path, parseJson<Config>(file.content)]))
  const scopes: AliasScope[] = []
  for (const path of configs.keys()) {
    let base: string | undefined, paths: Record<string, string[]> | undefined, pathsDir = ''
    let current: string | undefined = path
    for (let depth = 0; current && depth < 6; depth++) {
      const config: Config | undefined = configs.get(current)
      const dir = folderOf(current)
      const options = config?.compilerOptions
      const ownBase = typeof options?.baseUrl === 'string' ? joinPath(dir, options.baseUrl) : undefined
      if (!paths && options?.paths) { paths = options.paths; pathsDir = ownBase ?? base ?? dir }
      base ??= ownBase
      const parents: unknown[] = Array.isArray(config?.extends) ? config.extends : [config?.extends]
      current = parents.filter((item): item is string => typeof item === 'string' && item.startsWith('.')).flatMap((item) => { const target = joinPath(dir, item); return target === undefined ? [] : [target, `${target}.json`] }).find((item) => configs.has(item))
    }
    if (base === undefined && !paths) continue
    scopes.push({ dir: folderOf(path), base, paths: Object.entries(paths ?? {}).filter(([, targets]) => Array.isArray(targets)).map(([pattern, targets]) => {
      const star = pattern.indexOf('*')
      return { prefix: star < 0 ? pattern : pattern.slice(0, star), suffix: star < 0 ? '' : pattern.slice(star + 1), exact: star < 0, targets: targets.flatMap((target) => { const joined = joinPath(pathsDir, target); return joined === undefined ? [] : [joined] }),
        // A bare "*" pattern also matches npm packages, so a miss there says nothing.
        certain: Boolean(pattern.slice(0, star < 0 ? undefined : star)) }
    }).sort((a, b) => b.prefix.length - a.prefix.length) })
  }
  // The nearest config to a file wins.
  scopes.sort((a, b) => b.dir.length - a.dir.length)
  const within = (dir: string, path: string) => !dir || path.startsWith(`${dir}/`)
  const paths = [...known]
  for (const file of sources) if (/(^|\/)(vite|vitest|webpack|astro|svelte|nuxt|rspack|rsbuild|electron\.vite|next|metro|babel)\.config\.[cm]?[jt]s$|(^|\/)\.babelrc$/i.test(file.path)) {
    const dir = folderOf(file.path)
    const found = bundlerAliases(maskSource(file.content)).flatMap(({ key, target }) => {
      const base = joinPath(dir, target)
      // Aliases can also rename npm packages, so keep only the ones that lead to project files.
      if (base === undefined || !paths.some((path) => path === base || within(base, path) || path.startsWith(`${base}.`))) return []
      const name = key.replace(/\/$/, '')
      return [{ prefix: `${name}/`, suffix: '', exact: false, targets: [`${base ? `${base}/` : ''}*`], certain: true }, ...(key.endsWith('/') ? [] : [{ prefix: name, suffix: '', exact: true, targets: [base], certain: true }])]
    })
    if (found.length) scopes.push({ dir, paths: found })
  }
  for (const { dir, data } of manifests) if (data.imports && typeof data.imports === 'object') scopes.push({ dir, paths: Object.entries(data.imports).filter(([key]) => key.startsWith('#')).map(([key, value]) => {
    const star = key.indexOf('*')
    return { prefix: star < 0 ? key : key.slice(0, star), suffix: star < 0 ? '' : key.slice(star + 1), exact: star < 0, targets: strings(value).filter((target) => target.startsWith('.')).flatMap((target) => sourceTargets(dir, target)), certain: strings(value).every((target) => target.startsWith('.')) }
  }) })
  scopes.sort((a, b) => b.dir.length - a.dir.length)
  const packages = manifests.flatMap(({ dir, data }) => dir && typeof data.name === 'string' && data.name ? [{ dir, name: data.name, data }] : [])
  const roots = [...new Set([...manifests.map(({ dir }) => dir), ''])].sort((a, b) => b.length - a.length)

  return (from: string, raw: string, style = false): Resolution => {
    let specifier = raw.replace(/(?!^)[?#].*$/, '') || raw
    // Images, fonts, and other formats are not mapped, so a missing one is not a broken link.
    const local = !/\.min\.(js|css)$|\.(svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp[34]|webm|wav|pdf|glsl|frag|vert|wasm|graphql|gql|txt|ya?ml|styl|node|glb|gltf|hdr)$/i.test(specifier)
    const folder = folderOf(from)
    if (style) {
      // `~package` is an older way to say that the path is not relative.
      specifier = specifier.replace(/^~(?=[^/])/, '')
      const target = specifier.startsWith('/') ? undefined : joinPath(folder, specifier)
      const file = find(target) ?? find(target?.replace(/([^/]+)$/, '_$1')) ?? find(target && `${target}/_index`)
      if (file || specifier.startsWith('.')) return { file, local }
    }
    if (specifier.startsWith('/')) {
      const file = [...roots.filter((dir) => within(dir, from)), folder].flatMap((dir) => [joinPath(dir, specifier), joinPath(dir, `public${specifier}`)]).map(find).find(Boolean)
      return { file, local: false }
    }
    if (specifier.startsWith('.')) return { file: find(joinPath(folder, specifier)), local }
    let matched = false
    for (const scope of scopes) {
      if (scope.dir && !from.startsWith(`${scope.dir}/`)) continue
      for (const alias of scope.paths) {
        if (alias.exact ? specifier !== alias.prefix : !(specifier.startsWith(alias.prefix) && specifier.endsWith(alias.suffix) && specifier.length >= alias.prefix.length + alias.suffix.length)) continue
        const rest = alias.exact ? '' : specifier.slice(alias.prefix.length, specifier.length - alias.suffix.length)
        for (const target of alias.targets) { const file = find(target.replace('*', () => rest)); if (file) return { file, local } }
        if (alias.certain) matched = true
      }
      if (scope.base !== undefined) { const file = find(joinPath(scope.base, specifier)); if (file) return { file, local } }
    }
    const owner = packages.find(({ name }) => specifier === name || specifier.startsWith(`${name}/`))
    if (owner) {
      const rest = specifier.slice(owner.name.length + 1)
      const file = find(exportTarget(owner.data, rest).flatMap((target) => sourceTargets(owner.dir, target)).find((target) => find(target))) ?? (rest ? find(joinPath(owner.dir, rest)) ?? find(joinPath(owner.dir, `src/${rest}`)) : find(`${owner.dir}/src/index`) ?? find(`${owner.dir}/index`))
      if (file) return { file, local }
    }
    // Without a config that says otherwise, these prefixes nearly always mean the package's source folder.
    const usual = specifier.match(/^(?:@|~|~~|@@)\/(.+)$/)?.[1] ?? specifier.match(/^\$(lib(?:\/.+)?)$/)?.[1]
    if (usual && !matched) for (const dir of roots) if (within(dir, from)) for (const base of ['src', 'app', '']) { const file = find(joinPath(dir, `${base}/${usual}`)); if (file) return { file, local } }
    return { local: local && matched }
  }
}

/** A manifest usually names the built file, so also look where its source would be. */
function sourceTargets(dir: string, target: string) {
  return [target, target.replace(/(^|\/)(dist|build|lib|out)\//, '$1src/'), target.replace(/(^|\/)(dist|build|lib|out)\//, '$1')].flatMap((item) => {
    const joined = joinPath(dir, item.replace(/\.d\.[cm]?ts$/, '.ts'))
    return joined === undefined ? [] : [joined]
  })
}

/** The files a package's `exports` map, or its older fields, name for a subpath. */
function exportTarget(data: Manifest, rest: string) {
  const exported = data.exports
  const wanted = rest ? `./${rest}` : '.'
  if (typeof exported === 'string') return rest ? [] : [exported]
  if (exported && typeof exported === 'object') {
    const entries = Object.entries(exported)
    if (!entries.some(([key]) => key.startsWith('.'))) return rest ? [] : strings(exported)
    for (const [key, value] of entries) {
      const star = key.indexOf('*')
      if (key === wanted) return strings(value)
      if (star >= 0 && wanted.startsWith(key.slice(0, star)) && wanted.endsWith(key.slice(star + 1)) && wanted.length >= key.length - 1) return strings(value).map((target) => target.replace('*', () => wanted.slice(star, wanted.length - (key.length - star - 1))))
    }
  }
  return rest ? [] : [data.source, data.module, data.main].filter((item): item is string => typeof item === 'string')
}

/** Reads `alias` entries whose target is written as a path, such as `'@': path.resolve(__dirname, 'src')`. */
function bundlerAliases(code: string) {
  const found: { key: string; target: string }[] = []
  let done = 0
  for (const match of code.matchAll(/\balias\s*:\s*([[{])/g)) {
    const from = match.index + match[0].length
    if (from < done) continue
    let depth = 1, end = from
    for (; end < code.length && depth; end++) { if ('[{'.includes(code[end])) depth++; else if (']}'.includes(code[end])) depth-- }
    done = end
    const block = code.slice(from, end - 1)
    const pathIn = (text: string) => { const parts = [...text.matchAll(/["']([^"'\s]+)["']/g)].map((item) => item[1]); return parts.length ? parts.join('/').replace(/^\/+/, '').replace(/\/\*?$/, '') : undefined }
    const add = (key: string | undefined, value: string) => { const target = pathIn(value); if (key && target) found.push({ key, target }) }
    if (match[1] === '[') { for (const item of block.split(/\bfind\s*:/).slice(1)) add(item.match(/^\s*["']([^"'\s]+)["']/)?.[1], item.split(/\breplacement\s*:/)[1] ?? '') }
    else { const keys = [...block.matchAll(/(?:["']([^"'\s]+)["']|([\w$]+))\s*:/g)]; keys.forEach((key, index) => add(key[1] ?? key[2], block.slice(key.index + key[0].length, keys[index + 1]?.index))) }
  }
  return found
}
