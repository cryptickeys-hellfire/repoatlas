import assert from 'node:assert/strict'
import { test } from 'node:test'
import { analyzeRepository, isMappable, maskSource } from '../src/analyzer.ts'
import { parseRepository } from '../src/github.ts'
import { unlinkedLanguages } from '../src/languages.ts'
import { folderGraph, foldersOf, furthestFrom, importCycles, mostConnected, neighbourhood, startingFile, tracePath, unimportedFiles, wholeProject } from '../src/graph.ts'

const analyze = (files: Record<string, string>) => analyzeRepository(Object.entries(files).map(([path, content]) => ({ path, content })), 'fixture')
const links = (files: Record<string, string>) => analyze(files).edges.map((edge) => `${edge.from} > ${edge.to}`)
const routes = (files: Record<string, string>) => analyze(files).routes.map((route) => `${route.path} ${route.file}`)

test('resolves relative, index, dynamic, require and re-export imports', () => {
  assert.deepEqual(links({ 'src/main.ts': `import a from './a'\nimport './lib'\nexport * from './b'\nawait import('./c')\nconst d = require('../d')`, 'src/a.ts': '', 'src/lib/index.ts': '', 'src/b.tsx': '', 'src/c.js': '', 'd.js': '' }),
    ['src/main.ts > src/a.ts', 'src/main.ts > src/b.tsx', 'src/main.ts > src/lib/index.ts', 'src/main.ts > src/c.js', 'src/main.ts > d.js'])
})

test('maps .js specifiers to TypeScript sources', () => {
  assert.deepEqual(links({ 'main.ts': `import './a.js'\nimport './b.js'\nimport './c.mjs'`, 'a.ts': '', 'b.tsx': '', 'c.mts': '' }), ['main.ts > a.ts', 'main.ts > b.tsx', 'main.ts > c.mts'])
})

test('ignores import text in comments, strings, templates and regular expressions', () => {
  assert.deepEqual(links({ 'main.ts': [`// import './a'`, `/* import './a' */`, 'const s = `import "./a" ${`import "./a"`}`', `const q = "import x from './a'"`, `const r = /['"\`]\\/\\*/`, `const u = 'https://x.dev' // import './a'`, `switch (1) { case 1: // import './a'\n}`, `import './b'`].join('\n'), 'a.ts': '', 'b.ts': '' }), ['main.ts > b.ts'])
})

test('keeps reading after apostrophes and URLs in JSX text', () => {
  assert.deepEqual(links({ 'main.tsx': `const a = <p>Don't stop https://x.dev</p>\nconst b = import('./b')`, 'b.ts': '' }), ['main.tsx > b.ts'])
})

test('masking keeps offsets and line numbers', () => {
  const source = 'const a = `one\ntwo ${b} three`\n// note\nexport const c = 1'
  assert.equal(maskSource(source).length, source.length)
  assert.equal(analyze({ 'a.ts': source }).files[0].symbols[0].line, 4)
})

test('resolves tsconfig paths, including comments, extends and baseUrl', () => {
  assert.deepEqual(links({ 'tsconfig.json': `{ // app\n "compilerOptions": { "paths": { "@/*": ["./src/*"], }, }, }`, 'src/main.ts': `import '@/lib/a'`, 'src/lib/a.ts': '' }), ['src/main.ts > src/lib/a.ts'])
  assert.deepEqual(links({ 'tsconfig.base.json': '{"compilerOptions":{"baseUrl":".","paths":{"~/*":["app/*"]}}}', 'web/tsconfig.json': '{"extends":"../tsconfig.base"}', 'web/main.ts': `import '~/a'`, 'app/a.ts': '' }), ['web/main.ts > app/a.ts'])
  assert.deepEqual(links({ 'jsconfig.json': '{"compilerOptions":{"baseUrl":"src"}}', 'src/main.js': `import 'lib/a'\nimport 'react'`, 'src/lib/a.js': '' }), ['src/main.js > src/lib/a.js'])
})

test('resolves workspace packages by name', () => {
  assert.deepEqual(links({ 'package.json': '{"name":"root"}', 'packages/ui/package.json': '{"name":"@acme/ui"}', 'packages/ui/src/index.ts': '', 'packages/ui/src/button.tsx': '', 'apps/web/main.ts': `import '@acme/ui'\nimport '@acme/ui/button'` }), ['apps/web/main.ts > packages/ui/src/index.ts', 'apps/web/main.ts > packages/ui/src/button.tsx'])
})

test('resolves stylesheet imports and Sass partials', () => {
  assert.deepEqual(links({ 'a.scss': `/* @import './c.css' */\n@use 'vars';\n@import url("./b.css");`, '_vars.scss': '', 'b.css': '', 'c.css': '' }), ['a.scss > _vars.scss', 'a.scss > b.css'])
})

test('reports broken local imports but not packages or assets', () => {
  const repo = analyze({ 'tsconfig.json': '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}', 'main.ts': `import './gone'\nimport '@/gone'\nimport 'react'\nimport './logo.svg'\nimport './chart.utils'\nimport '../../outside'` })
  assert.deepEqual(repo.files.find((file) => file.path === 'main.ts')?.unresolved, ['./gone', '@/gone', './chart.utils', '../../outside'])
})

test('finds declared, listed, default and re-exported symbols', () => {
  const names = analyze({ 'a.ts': `const a = 1, b = 2\nexport { a, b as c }\nexport default a\nexport async function* go() {}\nexport abstract class K {}\nexport type T = string\nexport { x } from './x'\nexport * as ns from './y'` }).files[0].symbols.map((symbol) => symbol.name)
  assert.deepEqual(names, ['a', 'c', 'default', 'go', 'K', 'T', 'x', 'ns'])
})

test('finds Next.js routes, and only treats pages/ as routes when Next.js is used', () => {
  assert.deepEqual(routes({ 'package.json': '{"dependencies":{"next":"15"}}', 'app/(shop)/cart/page.tsx': '', 'app/@modal/x/page.tsx': '', 'app/api/hi/route.ts': '', 'src/pages/index.tsx': '', 'src/pages/blog/[slug].tsx': '', 'src/pages/_app.tsx': '' }),
    ['/ src/pages/index.tsx', '/api/hi app/api/hi/route.ts', '/blog/[slug] src/pages/blog/[slug].tsx', '/cart app/(shop)/cart/page.tsx', '/x app/@modal/x/page.tsx'])
  assert.deepEqual(routes({ 'package.json': '{}', 'src/pages/Home.tsx': '', 'src/main.tsx': '' }), [])
})

test('finds nested React Router routes in JSX', () => {
  const app = `import { Home } from './Home'\nimport Team from './Team'\nconst User = lazy(() => import('./User'))\n<Routes><Route path="/" element={<Home />} /><Route path="team" element={<Auth><Team a={1} /></Auth>}><Route index element={<Home />} /><Route path=":id" element={<User />} /></Route><Route path="*" element={<Navigate to="/" />} /></Routes>`
  assert.deepEqual(routes({ 'src/App.tsx': app, 'src/Home.tsx': '', 'src/Team.tsx': '', 'src/User.tsx': '' }), ['/ src/Home.tsx', '/team src/Team.tsx', '/team src/Home.tsx', '/team/:id src/User.tsx'])
})

test('finds nested React Router routes in objects', () => {
  const app = `import Root from './Root'\nimport Home from './Home'\nconst router = createBrowserRouter([{ path: '/', element: <Root />, children: [{ index: true, Component: Home }, { path: 'about', lazy: () => import('./About') }] }])`
  assert.deepEqual(routes({ 'main.tsx': app, 'Root.tsx': '', 'Home.tsx': '', 'About.tsx': '' }).sort(), ['/ Home.tsx', '/ Root.tsx', '/about About.tsx'])
})

test('uses the root manifest and survives malformed ones', () => {
  assert.deepEqual(analyze({ 'apps/web/package.json': '{"scripts":{"no":"no"}}', 'package.json': '{"scripts":{"build":"tsc"}}' }).scripts, [{ name: 'build', command: 'tsc' }])
  assert.deepEqual(analyze({ 'package.json': '{oops', 'a.ts': '' }).scripts, [])
})

test('traces shortest paths and survives import cycles', () => {
  const repo = analyze({ 'a.ts': `import './b'\nimport './c'`, 'b.ts': `import './d'\nimport './a'`, 'c.ts': `import './b'`, 'd.ts': '' })
  assert.deepEqual(tracePath(repo, 'a.ts', 'd.ts'), ['a.ts', 'b.ts', 'd.ts'])
  assert.deepEqual(tracePath(repo, 'd.ts', 'a.ts'), [])
  assert.equal(furthestFrom(repo, 'a.ts'), 'd.ts')
  assert.equal(mostConnected(repo, 1)[0].path, 'b.ts')
  assert.equal(startingFile(repo), 'b.ts')
  const near = neighbourhood(repo, 'b.ts', [1, 1])
  assert.equal(new Set(near.nodes.map((node) => node.path)).size, near.nodes.length)
  assert.ok(near.hiddenCount >= 1)
})

test('stays fast on large and awkward files', () => {
  const started = performance.now()
  analyze({ 'big.js': 'export const a = 1;\n'.repeat(25_000), 'open.js': 'import { '.repeat(20_000), 'tick.js': '`${'.repeat(20_000), 'quote.js': `'`.repeat(100_001), 'slash.js': '(/a'.repeat(50_000), 'route.tsx': '<Route path="a" '.repeat(5_000) })
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)}ms`)
})

test('finds import cycles once each, with a real loop', () => {
  const repo = analyze({ 'a.ts': `import './b'`, 'b.ts': `import './c'\nimport './z'`, 'c.ts': `import './a'\nimport './b'`, 'x.ts': `import './y'`, 'y.ts': `import './x'`, 'z.ts': '', 'self.ts': `import './self'` })
  const cycles = importCycles(repo)
  assert.deepEqual(cycles.map((cycle) => cycle.files), [3, 2])
  for (const { loop } of cycles) loop.forEach((path, index) => assert.ok(repo.edges.some((edge) => edge.from === path && edge.to === loop[(index + 1) % loop.length])))
  assert.deepEqual(importCycles(analyze({ 'a.ts': `import './b'`, 'b.ts': '' })), [])
})

test('handles very long import chains', () => {
  const chain = Object.fromEntries(Array.from({ length: 1500 }, (_, index) => [`f${index}.ts`, `import './f${(index + 1) % 1500}'`]))
  assert.equal(importCycles(analyze(chain))[0].files, 1500)
})

test('lists loose files but not entry points, tests, config or framework files', () => {
  assert.deepEqual(unimportedFiles(analyze({ 'src/main.ts': `import './used'`, 'src/used.ts': '', 'src/loose.ts': '', 'src/a.test.ts': '', 'vite.config.ts': '', 'app/layout.tsx': '', 'app/page.tsx': '', 'env.d.ts': '' })), ['src/loose.ts'])
})

test('whole-project map layers files, keeps the selection, and stays within its limit', () => {
  const repo = analyze({ 'a.ts': `import './c'\nimport './b'`, 'b.ts': `import './c'`, 'c.ts': '', 'p.ts': `import './q'`, 'q.ts': `import './p'`, 'alone.ts': '' })
  const layers = Object.fromEntries(wholeProject(repo, 'b.ts', 50).nodes.map((node) => [node.path, [node.layer, node.hop]]))
  assert.deepEqual([layers['a.ts'], layers['b.ts'], layers['c.ts']], [[0, -1], [1, 0], [2, 1]])
  assert.ok('p.ts' in layers && 'q.ts' in layers && layers['alone.ts'] > layers['q.ts'])
  assert.equal(wholeProject(repo, 'alone.ts', 2).nodes.length, 3)
})

const broken = (files: Record<string, string>) => analyze(files).files.flatMap((file) => file.unresolved)
const kinds = (files: Record<string, string>) => analyze(files).routes.map((route) => `${route.kind} ${route.path}`)

test('reads imports in Vue, Svelte, Astro and MDX files, and only from their code', () => {
  assert.deepEqual(links({ 'A.vue': `<template><p>Don't import './no'</p></template>\n<!-- <script>import './no'</script> -->\n<script setup lang="ts" generic="T">\nimport B from './B.svelte'\nexport const x = 1\n</script>\n<style lang="scss" scoped>@use './v';</style>`, 'B.svelte': `<script context="module">import './c'</script>\n<script>\nimport './d'\n</script>`, 'c.ts': '', 'd.ts': '', 'no.ts': '', '_v.scss': '' }), ['A.vue > B.svelte', 'A.vue > _v.scss', 'B.svelte > c.ts', 'B.svelte > d.ts'])
  assert.deepEqual(links({ 'p.astro': `---\nimport './a'\n---\n<p>import './no'</p><script>import './b'</script>`, 'a.ts': '', 'b.ts': '', 'no.ts': '', 'q.mdx': `import A from './a'\n\nText import './no'\n\n\`\`\`js\nimport './no'\n\`\`\`` }), ['p.astro > a.ts', 'p.astro > b.ts', 'q.mdx > a.ts'])
  assert.equal(analyze({ 'A.vue': '<template>\n</template>\n<script>\nexport const x = 1\n</script>' }).files[0].symbols[0].line, 4)
})

test('follows scripts and styles from HTML pages, and treats them as entry points', () => {
  const repo = analyze({ 'index.html': `<link rel="stylesheet" href="css/a.css"><link rel="icon" href="x.svg"><script type="module" src="/js/boot.js"></script><script src="https://cdn.dev/x.js"></script><script src="bundle.js"></script>`, 'css/a.css': '', 'js/boot.js': '' })
  assert.deepEqual(repo.edges.map((edge) => edge.to), ['js/boot.js', 'css/a.css'])
  assert.deepEqual(repo.entrypoints, ['js/boot.js'])
  assert.deepEqual(repo.files.flatMap((file) => file.unresolved), [])
})

test('reads aliases from bundler configs, package imports and common conventions', () => {
  const config = `export default { resolve: { alias: { '@app': path.resolve(__dirname, './src'), api: fileURLToPath(new URL('./server/api', import.meta.url)), vue: 'vue/dist/vue.js' } } }`
  assert.deepEqual(links({ 'vite.config.js': config, 'src/a.js': `import '@app/b'\nimport 'api'\nimport 'vue'`, 'src/b.js': '', 'server/api/index.js': '' }), ['src/a.js > src/b.js', 'src/a.js > server/api/index.js'])
  assert.deepEqual(broken({ 'vite.config.js': config, 'src/a.js': `import '@app/gone'\nimport 'vue'\nimport 'react'` }), ['@app/gone'])
  assert.deepEqual(links({ 'vite.config.ts': `alias: [{ find: '~x', replacement: path.join(root, 'src', 'x') }]`, 'main.ts': `import '~x/y'`, 'src/x/y.ts': '' }), ['main.ts > src/x/y.ts'])
  assert.deepEqual(links({ 'package.json': '{"imports":{"#db":{"node":"./dist/db.js"},"#lib/*":"./lib/*.js"}}', 'main.ts': `import '#db'\nimport '#lib/a'`, 'src/db.ts': '', 'lib/a.ts': '' }), ['main.ts > src/db.ts', 'main.ts > lib/a.ts'])
  assert.deepEqual(links({ 'src/main.js': `import '@/a'\nimport '$lib/b'\nimport '@/not-installed'`, 'src/a.js': '', 'src/lib/b.js': '' }), ['src/main.js > src/a.js', 'src/main.js > src/lib/b.js'])
})

test('follows the exports map of a workspace package to its source', () => {
  assert.deepEqual(links({ 'packages/ui/package.json': '{"name":"ui","exports":{".":{"types":"./dist/main.d.ts","import":"./dist/main.js"},"./*":"./dist/parts/*.js"}}', 'packages/ui/src/main.ts': '', 'packages/ui/src/parts/x.ts': '', 'web/a.ts': `import 'ui'\nimport 'ui/x'` }), ['web/a.ts > packages/ui/src/main.ts', 'web/a.ts > packages/ui/src/parts/x.ts'])
})

test('follows workers and import.meta.glob', () => {
  assert.deepEqual(links({ 'a.ts': `new Worker(new URL('./w.ts', import.meta.url))\nnew URL('./', import.meta.url)\nimport.meta.glob<Page>('./pages/**/*.{ts,tsx}')`, 'w.ts': '', 'pages/x.tsx': '', 'pages/deep/y.ts': '', 'pages/z.css': '' }).sort(), ['a.ts > pages/deep/y.ts', 'a.ts > pages/x.tsx', 'a.ts > w.ts'])
  assert.deepEqual(broken({ 'a.ts': `new URL('./img', import.meta.url)` }), [])
})

test('type-only imports do not make a cycle, mixed ones do', () => {
  assert.equal(importCycles(analyze({ 'a.ts': `import type { B } from './b'\nimport { type C, type D } from './b'`, 'b.ts': `import './a'` })).length, 0)
  assert.equal(importCycles(analyze({ 'a.ts': `import type { B } from './b'\nimport { b } from './b'`, 'b.ts': `import './a'` })).length, 1)
  assert.equal(importCycles(analyze({ 'a.ts': `import type from './b'`, 'b.ts': `import { type A, a } from './a'` })).length, 1)
})

test('finds routes in other frameworks', () => {
  assert.deepEqual(kinds({ 'package.json': '{"devDependencies":{"@sveltejs/kit":"2"}}', 'src/routes/+page.svelte': '', 'src/routes/(app)/blog/[slug]/+page.svelte': '', 'src/routes/blog/+page.server.ts': '', 'src/routes/api/x/+server.ts': '' }), ['SvelteKit /', 'SvelteKit endpoint /api/x', 'SvelteKit /blog/[slug]'])
  assert.deepEqual(kinds({ 'package.json': '{"dependencies":{"nuxt":"3"}}', 'pages/index.vue': '', 'pages/u/[id].vue': '', 'server/api/hi.get.ts': '' }), ['Nuxt /', 'Nuxt endpoint /api/hi', 'Nuxt /u/[id]'])
  assert.deepEqual(kinds({ 'package.json': '{"dependencies":{"astro":"5"}}', 'src/pages/index.astro': '', 'src/pages/post.md': '', 'src/pages/_x.astro': '' }), ['Astro /', 'Astro /post'])
  assert.deepEqual(kinds({ 'r.ts': `import { createRouter } from 'vue-router'\nimport Home from './Home.vue'\ncreateRouter({ routes: [{ path: '/', component: Home, children: [{ path: 'x', component: () => import('./X.vue') }] }] })`, 'Home.vue': '', 'X.vue': '' }), ['Vue Router /', 'Vue Router /x'])
  assert.deepEqual(kinds({ 's.js': `const express = require('express')\napp.get('/users', a)\nrouter.post('/users', b)\nmap.get('/no')` }), ['GET endpoint /users', 'POST endpoint /users'])
  assert.deepEqual(kinds({ 'c.js': `import axios from 'axios'\nserver.get('/users')` }), [])
})

test('files named in manifests and configs, or loaded by a framework, are not called unused', () => {
  assert.deepEqual(unimportedFiles(analyze({ 'package.json': '{"bin":{"x":"./dist/run.js"},"scripts":{"seed":"tsx db/seed.ts"},"dependencies":{"nuxt":"3"}}', 'dist2/x.ts': '', 'db/seed.ts': '', 'vitest.config.ts': `setupFiles: ['./setup-dom.ts']`, 'setup-dom.ts': '', 'components/A.vue': '', 'loose.vue': '' })), ['dist2/x.ts', 'loose.vue'])
})

test('groups a project into a limited number of folders', () => {
  const files = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`src/${index % 3 ? `area${index % 5}` : 'ui/deep'}/f${index}.ts`, `import '../../src/main'\nimport './f${(index + 15) % 60}'`]))
  const repo = analyze({ ...files, 'src/main.ts': '', 'alone.ts': '' })
  for (const limit of [1, 3, 8, 30]) {
    const folders = foldersOf(repo, limit)
    assert.ok(folders.length <= limit, `${folders.length} > ${limit}`)
    assert.equal(folders.reduce((total, folder) => total + folder.files.length, 0), 62)
    assert.equal(new Set(folders.map((folder) => folder.path)).size, folders.length)
  }
  const graph = folderGraph(repo, 'src/main.ts', 30)
  assert.equal(graph.nodes[0].path, 'src/')
  assert.equal(graph.nodes[0].hop, 0)
  assert.equal(graph.hiddenCount, 0)
  assert.ok(graph.edges.every((edge) => edge.from !== edge.to && graph.nodes.some((node) => node.path === edge.from) && graph.nodes.some((node) => node.path === edge.to)))
})

test('stays fast on awkward markup', () => {
  const started = performance.now()
  analyze({ 'a.html': '<script'.repeat(40_000), 'b.vue': '<script>'.repeat(40_000), 'c.html': '<!--'.repeat(60_000), 'd.svelte': '<style><link '.repeat(20_000), 'e.astro': '---\n'.repeat(50_000), 'vite.config.ts': 'alias: {'.repeat(3_000), 'f.ts': 'import.meta.glob<'.repeat(10_000), 'package.json': `"${'a/'.repeat(50_000)}"` })
  assert.ok(performance.now() - started < 3000, `took ${Math.round(performance.now() - started)}ms`)
})

test('reads GitHub links, git addresses and owner/name', () => {
  const plain = { owner: 'a-b', repo: 'c.d', tree: [] }
  for (const text of ['a-b/c.d', ' https://github.com/a-b/c.d/ ', 'github.com/a-b/c.d.git', 'git@github.com:a-b/c.d.git', 'https://www.github.com/a-b/c.d?tab=readme#top', 'https://github.com/a-b/c.d/issues/4']) assert.deepEqual(parseRepository(text), plain, text)
  assert.deepEqual(parseRepository('https://github.com/a/b/tree/main/packages/my%20app')?.tree, ['main', 'packages', 'my app'])
  assert.deepEqual(parseRepository('https://github.com/a/b/blob/main/src/x.ts')?.tree, ['main'])
  for (const text of ['', 'hello', 'https://gitlab.com/a/b', 'https://github.com/a', 'a/..', '-a/b']) assert.equal(parseRepository(text), undefined, text)
})

test('names the languages it cannot follow', () => {
  assert.deepEqual(unlinkedLanguages(['a.ex', 'b.exs', 'c.jl', 'd.rs', 'e.ts', 'constructor', 'f.constructor']), ['Elixir', 'Julia'])
})

test('lists every kind of file, without opening secrets or binaries', () => {
  const repo = analyze({ 'logo.png': 'x', '.env': 'KEY=1', '.env.example': 'KEY=', 'data.csv': 'a,b', 'Makefile': 'all:', 'deploy.key': 'x', 'package-lock.json': '{}' })
  assert.equal(repo.files.length, 7)
  assert.deepEqual(repo.files.filter((file) => file.content).map((file) => file.path).sort(), ['.env.example', 'Makefile', 'data.csv'])
})

test('follows Rust modules, use trees, crates and paths', () => {
  assert.deepEqual(links({
    'Cargo.toml': '[workspace]\nmembers = ["app", "my-core"]', 'app/Cargo.toml': '[package]\nname = "app"', 'my-core/Cargo.toml': '[package]\nname = "my-core"',
    'app/src/main.rs': `mod net;\n// mod gone;\nmod inline { mod deep; }\nuse my_core::{shape::{self, Area}, Error};\nfn f<'a>(x: &'a str) { net::tcp::open(); let s = "mod nope;"; }`,
    'app/src/net/mod.rs': 'pub mod tcp;', 'app/src/net/tcp.rs': 'use super::super::inline;\nuse crate::net as n;', 'app/src/inline/deep.rs': '',
    'my-core/src/lib.rs': 'pub mod shape;\npub struct Error;', 'my-core/src/shape.rs': 'fn a() -> crate::Error { todo!() }',
  }).sort(), ['app/src/main.rs > app/src/inline/deep.rs', 'app/src/main.rs > app/src/net/mod.rs', 'app/src/main.rs > my-core/src/lib.rs', 'app/src/main.rs > my-core/src/shape.rs', 'app/src/net/mod.rs > app/src/net/tcp.rs', 'app/src/net/tcp.rs > app/src/main.rs', 'app/src/net/tcp.rs > app/src/net/mod.rs', 'my-core/src/lib.rs > my-core/src/shape.rs', 'my-core/src/shape.rs > my-core/src/lib.rs'])
})

test('Rust: missing modules are reported, loops are not, orphans are unused', () => {
  const repo = analyze({ 'src/lib.rs': 'mod a;\nmod gone;', 'src/a.rs': 'use crate::b;', 'src/orphan.rs': '' })
  assert.deepEqual(repo.files.find((file) => file.path === 'src/lib.rs')!.unresolved, ['mod gone'])
  assert.deepEqual(importCycles(repo), [])
  assert.deepEqual(unimportedFiles(repo), ['src/orphan.rs'])
  assert.deepEqual(repo.entrypoints, ['src/lib.rs'])
})

test('follows Python packages and tells deferred imports apart', () => {
  const files = { 'pkg/__init__.py': 'from .app import App', 'pkg/app.py': `import os, json\nfrom . import helpers\nfrom .models import (\n  User,  # a comment\n  Team,\n)\nfrom .gone import x\ns = "import pkg.no"`, 'pkg/helpers.py': 'def f():\n    from .app import App', 'pkg/models.py': 'from pkg.app import App', 'pkg/no.py': '', 'pkg/json.py': '', 'run.py': 'import pkg.helpers as h\nif __name__ == "__main__": pass' }
  assert.deepEqual(links(files).sort(), ['pkg/__init__.py > pkg/app.py', 'pkg/app.py > pkg/helpers.py', 'pkg/app.py > pkg/models.py', 'pkg/helpers.py > pkg/app.py', 'pkg/models.py > pkg/app.py', 'run.py > pkg/helpers.py'])
  assert.deepEqual(analyze(files).files.find((file) => file.path === 'pkg/app.py')!.unresolved, ['.gone'])
  assert.deepEqual(importCycles(analyze(files)).map((cycle) => [...cycle.loop].sort()), [['pkg/app.py', 'pkg/models.py']])
  assert.deepEqual(analyze(files).entrypoints, ['run.py'])
})

test('follows Go packages to the file that defines what is used', () => {
  assert.deepEqual(links({ 'go.mod': 'module example.com/x\n', 'main.go': 'package main\nimport (\n\t"fmt"\n\tst "example.com/x/store"\n)\nfunc main() { st.Open(); helper(); fmt.Println("st.Close()") }', 'util.go': 'package main\nfunc helper() {}', 'store/open.go': 'package store\nfunc Open() {}', 'store/close.go': 'package store\nfunc Close() {}' }), ['main.go > util.go', 'main.go > store/open.go'])
})

test('follows includes, class names and package paths in other languages', () => {
  assert.deepEqual(links({ 'src/main.c': '#include <stdio.h>\n#include "util.h"\n// #include "no.h"', 'include/util.h': '', 'include/no.h': '' }), ['src/main.c > include/util.h'])
  assert.deepEqual(links({ 'a/App.java': 'class App { Store s; /* Other */ }', 'a/Store.java': 'public class Store {}', 'a/Other.java': 'class Other {}' }), ['a/App.java > a/Store.java'])
  assert.deepEqual(links({ 'App.cs': 'namespace X {\n    class App { Repo r; }\n}', 'Repo.cs': 'namespace X;\npublic sealed class Repo {}' }), ['App.cs > Repo.cs'])
  assert.deepEqual(links({ 'lib/a.rb': "require_relative 'b'\nrequire 'json'", 'lib/b.rb': '' }), ['lib/a.rb > lib/b.rb'])
  assert.deepEqual(links({ 'pubspec.yaml': 'name: shop', 'lib/main.dart': "import 'package:shop/cart.dart';\nimport 'dart:io';", 'lib/cart.dart': '' }), ['lib/main.dart > lib/cart.dart'])
})

test('reads web routes in other languages', () => {
  assert.deepEqual(routes({ 'app.py': '@app.get("/items/{id}")\ndef f(): pass\n@mock.patch("a.b")\ndef g(): pass', 'main.go': 'package main\nfunc f() { r.GET("/ping", h) }', 'src/main.rs': 'fn f() { Router::new().route("/x", get(h)) }', 'C.java': '@GetMapping("/users")\nclass C {}' }), ['/items/{id} app.py', '/ping main.go', '/users C.java', '/x src/main.rs'])
})

test('skips build output from other toolchains but not folders that share a name', () => {
  for (const path of ['target/debug/x.js', 'a/target/wasm32/release/x.js', '.venv/lib/x.js', 'b/site-packages/x.js', 'build/x.js', 'vendor/a/b.go', 'app/dist/x.js', 'web/bin/Debug/x.dll']) assert.equal(isMappable(path), false, path)
  for (const path of ['src/target/index.ts', 'src/release/index.ts', 'crates/a/src/build/mod.rs', 'src/vendor/tokens.rs']) assert.equal(isMappable(path), true, path)
})

test('stays fast on awkward files in other languages', () => {
  for (const [path, text] of [['a.py', 'from a import (\n'], ['a.rs', 'use a::{'], ['a.rs', 'mod a{'], ['a.go', '"'], ['a.cs', '@"'], ['a.c', '/*']]) {
    const started = performance.now()
    analyze({ [path]: text.repeat(20_000) })
    assert.ok(performance.now() - started < 2000, `${path} ${text}`)
  }
})
