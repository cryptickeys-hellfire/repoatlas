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
}

export type RepoRoute = { path: string; file: string; kind: string }
export type RepoModel = {
  name: string
  files: RepoFile[]
  routes: RepoRoute[]
  scripts: { name: string; command: string }[]
  edges: { from: string; to: string }[]
  entrypoints: string[]
  tests: string[]
  analyzedAt: string
  source: 'demo' | 'local'
}

type Manifest = { name?: unknown; scripts?: Record<string, unknown>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
type Config = { extends?: unknown; compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }
type AliasScope = { dir: string; base?: string; paths: { prefix: string; suffix: string; exact: boolean; targets: string[] }[] }
type Resolution = { file?: string; local: boolean }

const CODE = /\.([cm]?[jt]s|[jt]sx)$/i
const SUPPORTED = /\.([cm]?[jt]s|[jt]sx|css|scss|json|md)$/i
const IGNORED = /(^|\/)(node_modules|\.git|dist|build|coverage|\.next|vendor|\.turbo|__MACOSX)(\/|$)/
const TEST = /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)(__tests__|tests?)\/.*\.[cm]?[jt]sx?$/i
const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mts', '.cts', '.mjs', '.cjs', '.json', '.css', '.scss', '.md']
const MAX_CHARS = 600_000

export const isCode = (path: string) => CODE.test(path)
export const isMappable = (path: string) => SUPPORTED.test(path) && !IGNORED.test(path)
/** The manifest closest to the project root, so a monorepo reports its own name and scripts. */
export const rootManifest = <T extends { path: string }>(files: T[]) => files.filter((file) => /(^|\/)package\.json$/i.test(file.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0]

export function analyzeRepository(input: { path: string; content: string }[], name: string, source: 'demo' | 'local' = 'local'): RepoModel {
  const sources = input
    .map((file) => ({ path: cleanPath(file.path), content: file.content }))
    .filter((file) => isMappable(file.path) && file.content.length <= MAX_CHARS)
    .sort((a, b) => a.path.localeCompare(b.path))
  const manifests = sources.filter((file) => /(^|\/)package\.json$/i.test(file.path)).map((file) => ({ dir: folderOf(file.path), data: parseJson<Manifest>(file.content) ?? {} }))
  const root = rootManifest(sources)
  const rootData = (root && parseJson<Manifest>(root.content)) ?? {}
  const usesNext = manifests.some(({ data }) => data.dependencies?.next ?? data.devDependencies?.next)
  const resolve = createResolver(sources, manifests)

  const routes: RepoRoute[] = []
  const files: RepoFile[] = sources.map(({ path, content }) => {
    const scripted = isCode(path)
    const code = scripted ? maskSource(content) : ''
    const imports = scripted ? codeImports(code) : /\.s?css$/i.test(path) ? styleImports(content) : []
    const resolved = imports.map((specifier) => ({ specifier, ...resolve(path, specifier) }))
    if (scripted) {
      const route = nextRoute(path, usesNext)
      if (route) routes.push(route)
      if (!TEST.test(path)) routes.push(...reactRouterRoutes(path, code, (specifier) => resolve(path, specifier).file))
    }
    return {
      path, content, imports, lines: content.split(/\r?\n/).length,
      dependencies: [...new Set(resolved.flatMap(({ file }) => file && file !== path ? [file] : []))],
      unresolved: resolved.filter(({ file, local }) => local && !file).map(({ specifier }) => specifier),
      symbols: scripted ? codeExports(code) : [],
      role: inferRole(path),
    }
  })

  const uniqueRoutes = [...new Map(routes.map((route) => [`${route.path}|${route.file}`, route])).values()].sort((a, b) => a.path.localeCompare(b.path))
  return {
    name: name || (typeof rootData.name === 'string' && rootData.name) || 'Local repository',
    files, routes: uniqueRoutes,
    scripts: Object.entries(rootData.scripts ?? {}).flatMap(([script, command]) => typeof command === 'string' ? [{ name: script, command }] : []),
    edges: files.flatMap((file) => file.dependencies.map((dependency) => ({ from: file.path, to: dependency }))),
    entrypoints: files.filter((file) => isEntrypoint(file.path)).map((file) => file.path).slice(0, 12),
    tests: files.filter((file) => TEST.test(file.path)).map((file) => file.path),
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

function codeImports(code: string) {
  const patterns = [
    /\b(?:import|export)\b[\w$\s,*]*(?:\{[^{}]*\}[\w$\s,*]*)?\bfrom\s*["']([^"'\s]+)["']/g,
    /\bimport\s*["']([^"'\s]+)["']/g,
    /\b(?:import|require)\s*\(\s*["']([^"'\s]+)["']/g,
  ]
  return [...new Set(patterns.flatMap((pattern) => [...code.matchAll(pattern)].map((match) => match[1])))]
}

function styleImports(content: string) {
  const code = content.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...new Set([...code.matchAll(/@(?:import|use|forward)\s+(?:url\(\s*)?["']?([^"'()\s;]+)/g)].map((match) => match[1]).filter((path) => !/^(https?:|\/\/|sass:)/.test(path)))]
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

  let line = 1, cursor = 0
  return [...found.values()].sort((a, b) => a.index - b.index).map(({ name, index, kind }) => {
    for (; cursor < index; cursor++) if (code[cursor] === '\n') line++
    return { name, line, kind }
  })
}

function inferRole(path: string) {
  if (TEST.test(path)) return 'Test'
  if (/\.s?css$/i.test(path)) return 'Styles'
  if (/\.json$/i.test(path) || /(^|\/)[\w.-]+\.config\.[cm]?[jt]s$/i.test(path)) return 'Config'
  if (/\.md$/i.test(path)) return 'Docs'
  if (/(^|\/)(routes?|pages?)\//i.test(path) || /(^|\/)(page|layout|route)\.[jt]sx?$/i.test(path)) return 'Route'
  if (/(^|\/)components?\//i.test(path)) return 'Component'
  if (/(^|\/)hooks?\//i.test(path)) return 'Hook'
  if (/(^|\/)(api|server|services?)\//i.test(path)) return 'Service'
  if (/(^|\/)(types?|interfaces?)\/|\.d\.[cm]?ts$/i.test(path)) return 'Types'
  return 'Module'
}

/** Nested index files are usually barrels, so `index` only counts at a package's root or its src folder. */
function isEntrypoint(path: string) {
  if (TEST.test(path)) return false
  return /(^|\/)(main|app|server|cli)\.([cm]?[jt]s|[jt]sx)$/i.test(path) || /^(?:(?:apps|packages)\/[^/]+\/)?(?:src\/)?index\.([cm]?[jt]s|[jt]sx)$/i.test(path)
}

function nextRoute(path: string, usesNext: boolean): RepoRoute | undefined {
  const app = path.match(/(?:^|\/)app\/(?:(.+)\/)?(page|route)\.[jt]sx?$/i)
  if (app) {
    const segments = (app[1] ?? '').split('/').filter((part) => part && !/^\(.+\)$/.test(part) && !part.startsWith('@'))
    return { path: `/${segments.join('/')}`, file: path, kind: app[2].toLowerCase() === 'route' ? 'Route handler' : 'App Router' }
  }
  // A plain `pages/` folder is common outside Next.js, so file-based page routes need `next` in package.json.
  const page = usesNext ? path.match(/^(?:.*\/)?pages\/(.+)\.[jt]sx?$/i) : null
  if (page && !TEST.test(path) && !/(^|\/)_(app|document|error)$|\.d$/i.test(page[1])) return { path: `/${page[1].replace(/(^|\/)index$/i, '')}`, file: path, kind: 'Pages Router' }
  return undefined
}

function reactRouterRoutes(path: string, code: string, resolve: (specifier: string) => string | undefined): RepoRoute[] {
  const objects = /\b(create(Browser|Hash|Memory)Router|useRoutes|RouteObject)\b/.test(code)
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
  const add = (route: string, file: string | undefined) => { if (file) routes.push({ path: route || '/', file, kind: 'React Router' }) }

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
      const component = own.match(/\bComponent\s*:\s*([\w$]+)/)?.[1]
      const lazy = own.match(/\blazy\s*:[^,]*?\bimport\s*\(\s*["']([^"']+)["']/)?.[1]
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
      return { prefix: star < 0 ? pattern : pattern.slice(0, star), suffix: star < 0 ? '' : pattern.slice(star + 1), exact: star < 0, targets: targets.flatMap((target) => { const joined = joinPath(pathsDir, target); return joined === undefined ? [] : [joined] }) }
    }).sort((a, b) => b.prefix.length - a.prefix.length) })
  }
  // The nearest config to a file wins.
  scopes.sort((a, b) => b.dir.length - a.dir.length)
  const packages = manifests.flatMap(({ dir, data }) => dir && typeof data.name === 'string' && data.name ? [{ dir, name: data.name }] : [])

  return (from: string, raw: string): Resolution => {
    const specifier = raw.replace(/[?#].*$/, '') || raw
    // Images, fonts, and other formats are not mapped, so a missing one is not a broken link.
    const local = !/\.(?!(?:[cm]?[jt]s|[jt]sx|css|scss|json|md)$)(svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp[34]|webm|wav|pdf|glsl|frag|vert|wasm|vue|svelte|astro|graphql|gql|txt|html|ya?ml|less|sass|node|glb|gltf|hdr)$/i.test(specifier)
    const folder = folderOf(from)
    if (/\.s?css$/i.test(from)) {
      const target = joinPath(folder, specifier.replace(/^~/, ''))
      const file = find(target) ?? find(target?.replace(/([^/]+)$/, '_$1'))
      return { file, local: local && specifier.startsWith('.') }
    }
    if (specifier.startsWith('.')) return { file: find(joinPath(folder, specifier)), local }
    let matched = false
    for (const scope of scopes) {
      if (scope.dir && !from.startsWith(`${scope.dir}/`)) continue
      for (const alias of scope.paths) {
        if (alias.exact ? specifier !== alias.prefix : !(specifier.startsWith(alias.prefix) && specifier.endsWith(alias.suffix) && specifier.length >= alias.prefix.length + alias.suffix.length)) continue
        const rest = alias.exact ? '' : specifier.slice(alias.prefix.length, specifier.length - alias.suffix.length)
        for (const target of alias.targets) { const file = find(target.replace('*', () => rest)); if (file) return { file, local } }
        // A bare "*" pattern also matches npm packages, so a miss there says nothing.
        if (alias.prefix) matched = true
      }
      if (scope.base !== undefined) { const file = find(joinPath(scope.base, specifier)); if (file) return { file, local } }
    }
    const owner = packages.find(({ name }) => specifier === name || specifier.startsWith(`${name}/`))
    if (owner) {
      const rest = specifier.slice(owner.name.length + 1)
      const file = rest ? find(joinPath(owner.dir, rest)) ?? find(joinPath(owner.dir, `src/${rest}`)) : find(`${owner.dir}/src/index`) ?? find(`${owner.dir}/index`)
      if (file) return { file, local }
    }
    return { local: local && matched }
  }
}
