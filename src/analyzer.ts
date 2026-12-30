export type RepoFile = {
  path: string
  content: string
  lines: number
  imports: string[]
  dependencies: string[]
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

const extensions = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.json', '.css', '.scss', '.md']
const ignored = /(^|\/)(node_modules|\.git|dist|build|coverage|\.next|vendor|\.turbo)(\/|$)/
const supported = /\.(tsx?|jsx?|mjs|cjs|css|scss|json|md)$/i

export function analyzeRepository(input: { path: string; content: string }[], name: string, source: 'demo' | 'local' = 'local'): RepoModel {
  const packageFile = input.find((file) => /(^|\/)package\.json$/i.test(file.path))
  let packageData: { scripts?: Record<string, string>; name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {}
  try { if (packageFile) packageData = JSON.parse(packageFile.content) } catch { /* malformed manifest remains explorable */ }
  const usesNext = Boolean(packageData.dependencies?.next ?? packageData.devDependencies?.next)
  const paths = new Set(input.map((file) => cleanPath(file.path)))
  const sourceFiles = input
    .map((file) => ({ path: cleanPath(file.path), content: file.content }))
    .filter((file) => supported.test(file.path) && !ignored.test(file.path) && file.content.length < 600_000)
  const byPath = new Map(sourceFiles.map((file) => [file.path, file.content]))

  const files: RepoFile[] = sourceFiles.map(({ path, content }) => {
    const isCode = /\.(tsx?|jsx?|mjs|cjs)$/i.test(path)
    const imports = isCode ? extractImports(content) : []
    const symbols = isCode ? extractExports(content) : []
    const dependencies = imports.map((value) => resolveImport(path, value, paths, byPath)).filter((value): value is string => Boolean(value))
    return { path, content, lines: content.split(/\r?\n/).length, imports: [...new Set(imports)], dependencies: [...new Set(dependencies)], symbols: symbols.slice(0, 24), role: inferRole(path) }
  })

  const routes = files.flatMap((file) => [routeFor(file.path, usesNext), ...reactRouterRoutes(file.path, file.content, paths, byPath)]).filter((route): route is RepoRoute => Boolean(route))
  const tests = files.filter((file) => /(^|\/)(__tests__\/|.*\.(test|spec)\.)/i.test(file.path)).map((file) => file.path)
  const entrypoints = files.filter((file) => /(^|\/)(main|index|app|server|cli)\.(tsx?|jsx?|mjs|cjs)$/i.test(file.path) && !/(test|spec)\./i.test(file.path)).map((file) => file.path)
  const edges = files.flatMap((file) => file.dependencies.map((dependency) => ({ from: file.path, to: dependency })))
  return {
    name: name || packageData.name || 'Local repository', files, routes, scripts: Object.entries(packageData.scripts ?? {}).map(([script, command]) => ({ name: script, command })).slice(0, 20),
    edges, entrypoints: [...new Set(entrypoints)].slice(0, 12), tests, analyzedAt: new Date().toISOString(), source,
  }
}

function cleanPath(path: string) { return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '') }
function extractImports(content: string) {
  const matches = new Set<string>()
  const patterns = [
    /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s*)?["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  ]
  for (const pattern of patterns) { for (const match of content.matchAll(pattern)) if (match[1]) matches.add(match[1]) }
  return [...matches]
}
function extractExports(content: string) {
  const output: RepoFile['symbols'] = []
  const pattern = /\bexport\s+(?:default\s+)?(?:(?:async\s+)?(function|class|interface|type|enum|const|let|var)\s+)([A-Za-z_$][\w$]*)/g
  for (const match of content.matchAll(pattern)) {
    const before = content.slice(0, match.index ?? 0)
    output.push({ name: match[2], line: before.split('\n').length, kind: match[1] === 'interface' || match[1] === 'type' ? 'type' : match[1] })
  }
  return output.slice(0, 24)
}
function inferRole(path: string) {
  if (/(^|\/)(routes?|pages?)\//i.test(path) || /(^|\/)(page|layout|route)\.[jt]sx?$/i.test(path)) return 'Route'
  if (/(^|\/)(test|spec)s?(\/|\.)|__tests__/i.test(path)) return 'Test'
  if (/(^|\/)(components?)(\/|$)/i.test(path)) return 'Component'
  if (/(^|\/)(hooks?)(\/|$)/i.test(path)) return 'Hook'
  if (/(^|\/)(api|server|services?)(\/|$)/i.test(path)) return 'Service'
  if (/(^|\/)(types?|interfaces?)(\/|$)|\.d\.ts$/i.test(path)) return 'Types'
  if (/\.(css|scss)$/i.test(path)) return 'Styles'
  if (/\.(json|ya?ml)$/i.test(path)) return 'Config'
  return 'Module'
}
function routeFor(path: string, usesNext: boolean): RepoRoute | undefined {
  // A plain `pages/` folder is common outside Next.js, so file-based page routes need `next` in package.json.
  const page = usesNext ? path.match(/^(?:.*\/)?pages\/(.+)\.[jt]sx?$/i) : null
  if (page && !/(^|\/)_(app|document|error)$/i.test(page[1]) && !/\.(test|spec|d)$/i.test(page[1])) {
    return { path: `/${page[1].replace(/(^|\/)index$/i, '')}`, file: path, kind: 'Pages Router' }
  }
  const next = path.match(/(?:^|\/)(?:src\/)?(app|pages)\/(.+)\/(page|route)\.[jt]sx?$/i)
  const root = path.match(/(?:^|\/)(?:src\/)?(app|pages)\/(page|route)\.[jt]sx?$/i)
  if (next || root) {
    const match = next
    const folder = match?.[2]?.replace(/\/(page|route)$/i, '') ?? ''
    const routePath = `/${folder.split('/').filter(Boolean).filter((part) => !/^\(.+\)$/.test(part)).join('/')}` || '/'
    return { path: routePath, file: path, kind: match?.[1].toLowerCase() === 'pages' ? 'Pages Router' : 'App Router' }
  }
  // Only root-level starts count; nested index files are usually barrels, not routes.
  if (/^(?:(?:apps|packages)\/[^/]+\/)?(?:src\/)?(main|index|app)\.[jt]sx?$/i.test(path)) return { path: '/', file: path, kind: 'Application entry' }
  return undefined
}
function reactRouterRoutes(path: string, content: string, paths: Set<string>, byPath: Map<string, string>): RepoRoute[] {
  const components = new Map<string, string>()
  for (const match of content.matchAll(/import\s+\{([^}]+)\}\s+from\s*["']([^"']+)["']/g)) {
    const target = resolveImport(path, match[2], paths, byPath)
    if (target) for (const entry of match[1].split(',')) { const name = entry.trim().split(/\s+as\s+/).pop(); if (name) components.set(name, target) }
  }
  for (const match of content.matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']/g)) {
    const target = resolveImport(path, match[2], paths, byPath)
    if (target) components.set(match[1], target)
  }
  const routes: RepoRoute[] = []
  const starts = [...content.matchAll(/<Route\b/g)].map((match) => match.index ?? 0)
  for (const [index, start] of starts.entries()) {
    const block = content.slice(start, starts[index + 1] ?? content.length)
    const routePath = block.match(/\bpath\s*=\s*["']([^"']+)["']/)?.[1]
    const component = block.match(/\belement\s*=\s*\{\s*<([A-Za-z_$][\w$]*)\b/)?.[1]
    const target = component ? components.get(component) : undefined
    if (routePath && target) routes.push({ path: routePath, file: target, kind: 'React Router' })
  }
  return routes
}
function resolveImport(from: string, specifier: string, paths: Set<string>, byPath: Map<string, string>) {
  if (!specifier.startsWith('.')) return undefined
  const base = cleanPath(`${from.slice(0, from.lastIndexOf('/') + 1)}${specifier}`).split('/')
  const normalized: string[] = []
  for (const segment of base) { if (!segment || segment === '.') continue; if (segment === '..') normalized.pop(); else normalized.push(segment) }
  const target = normalized.join('/')
  const candidates = [target, ...extensions.map((extension) => target + extension), ...extensions.map((extension) => `${target}/index${extension}`)]
  return candidates.find((candidate) => paths.has(candidate) && byPath.has(candidate))
}
