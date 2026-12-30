# RepoAtlas

RepoAtlas turns a JavaScript or TypeScript repository into an explorable map of its files, imports, routes, exports, tests, and package scripts. Its shortest-path trace follows imports from an entry point or route to a chosen module, with every hop linked back to the file. It is designed to help a developer get oriented before making a change.

## Try the demo

Run the app and select **Overview**, **Routes & entry points**, **Modules**, **Tests & scripts**, or **Checks**. The included `atlas-workspace` sample is ready to explore. Search for a file or exported symbol with **Ctrl/⌘ K**, select a module to inspect its connections, and export a Markdown repository map.

The dependency map centers on the selected file. Amber marks files that use it and blue marks files it imports.

- **3D** shows up to two hops in each direction, in layers. Drag to orbit, or use the rotate, zoom, and reset buttons. Large neighborhoods are trimmed, and the map says how many nearby files are not drawn.
- **Whole project**, in 3D, lays out up to 240 linked files, with importers before the files they import.
- **2D** shows direct connections. It is the default when your system asks for reduced motion, and the fallback when WebGL is unavailable.

**Checks** lists import cycles, local imports that match no file, and code files that nothing imports. These are leads to verify, not proof: type-only imports count toward cycles, and files loaded from HTML or by a framework can look unused.

## Open a repository

- Choose **Open project** and select a source folder (Chrome or Edge), or
- Choose **Import ZIP** and select a source archive, or
- Drop a ZIP archive onto the page.

RepoAtlas analyzes source files inside the browser. It does not upload repository content, execute project code, install dependencies from the analyzed repository, or send code to an AI service. Generated folders such as `node_modules`, `.git`, `dist`, and `.next` are skipped. Imports and exports are analyzed with lightweight source matching; this is an orientation aid, not a compiler or complete static analyzer.

What it resolves:

- **Imports:** `import`, `export … from`, `import()` and `require()` with a literal path, plus CSS and Sass imports. Relative paths, `paths` and `baseUrl` from `tsconfig.json` or `jsconfig.json`, and workspace packages by name.
- **Routes:** Next.js `app` and `pages` conventions (`pages` routes need `next` in `package.json`), and React Router routes written as `<Route>` or as route objects with literal paths.
- **Tests and scripts:** test file names and folders, and scripts from the root `package.json`.

Current limits: JavaScript/TypeScript projects only. Aliases defined only in a bundler config, `package.json` `exports` and `imports` maps, `.vue`/`.svelte` files, computed import paths, and runtime behavior are not resolved. Tests are never run. Imports that look local but match no file are listed in **Checks**. Repositories are capped at 1,500 source files and 30 MB of source; images and other assets don’t count. Opening a project is not saved, so a refresh returns to the sample.

## Develop

```bash
npm install
npm run dev
```

Run the analyzer tests with `npm test` (Node 22.18 or newer). Build the static site with `npm run build`. The output is in `dist/`.

## Deploy to Vercel

The live site is https://repoatlas-kappa.vercel.app. Vercel is connected to this repository, so every push to `main` updates it. Other branches get their own preview deployment.

To deploy your own copy, import the repository in Vercel. `vercel.json` selects the Vite preset, which runs `npm run build` and serves `dist`. No environment variables or backend services are required.

## Architecture

- **Vite + React + TypeScript** for a static, client-rendered application.
- **Three.js** for the 3D map, loaded on demand and drawn only while the view is changing and on screen.
- **Local source matching** for import and export discovery without parsing or executing user code.
- **JSZip** for in-browser ZIP reading.
- No application backend, database, authentication, or telemetry.

The analyzer matches source text and intentionally does not claim semantic or runtime understanding of the project.
