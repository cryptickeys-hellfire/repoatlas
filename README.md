# RepoAtlas

RepoAtlas turns a code repository into an explorable map of its files, imports, routes, exports, tests, and package scripts. Its shortest-path trace follows imports from an entry point or route to a chosen module, with every hop linked back to the file. It is designed to help a developer get oriented before making a change.

## Try the demo

Run the app and select **Overview**, **Routes & entry points**, **Modules**, **Tests & scripts**, or **Checks**. The included `atlas-workspace` sample is ready to explore. Search for a file or exported symbol with **Ctrl/⌘ K**, select a module to inspect its connections, and export a Markdown repository map.

The dependency map centers on the selected file. Brown marks files that use it and blue marks files it imports.

- **3D** shows up to two hops in each direction, in layers. Drag to orbit, or use the rotate, zoom, and reset buttons. Smaller maps turn slowly until you point at them or press pause, and stay still when your system asks for reduced motion. Large neighborhoods are trimmed, and the map says how many nearby files are not drawn.
- **Folders**, in 3D, groups every file into up to 20 folders, sized by file count, with importers before what they import. It is the clearest view of a large project.
- **All files**, in 3D, lays out up to 240 files the same way, linked files first.
- **2D** shows direct connections. It is the default when your system asks for reduced motion, and the fallback when WebGL is unavailable.

**Checks** lists import cycles, local imports that match no file, and code files that nothing imports. Type-only imports don't count toward cycles, and files named in `package.json`, config files, HTML pages, or framework folders don't count as unused. These are still leads to verify, not proof.

Search for an exported symbol to jump to its line in the source.

## Open a repository

- Choose **From GitHub** and paste a link to a public repository, or a folder inside one, or
- Choose **Open project** and select a source folder, or
- Choose **Import ZIP** and select a source archive, or
- Drop a folder or ZIP archive onto the page.

In Chrome and Edge on a computer, **Rescan** reads an opened folder again after you edit files. Other browsers use a standard folder input, which can't be read again later.

For a GitHub link, the browser asks GitHub for the file list and then downloads each source file directly. There is no RepoAtlas server in between. Private repositories aren't supported, and GitHub allows about 60 file lists an hour from one connection.

Every file is listed, whatever its type. Images, other binaries, lock files, and files over 600 KB appear without their text. So do files that usually hold secrets, such as `.env` and private keys, which are never opened.

RepoAtlas analyzes source files inside the browser. It does not upload repository content, execute project code, install dependencies from the analyzed repository, or send code to an AI service. Generated folders such as `node_modules`, `.git`, `dist`, `.next`, `venv`, and Rust's `target` output are skipped, though `build`, `dist`, and `vendor` count as ordinary folders inside `src`.

The open project is kept in this browser's own storage (IndexedDB) so a refresh doesn't lose it. **Close project** deletes that copy, and opening another project replaces it.

What it resolves:

- **Files:** JavaScript, TypeScript, Vue, Svelte, Astro, MDX, HTML, CSS, Sass, and Less, plus the languages below.
- **Rust:** `mod`, `use`, written-out paths, and workspace crates from `Cargo.toml`.
- **Python:** absolute and relative imports. **Go:** packages from `go.mod`, linked to the file that defines what is used.
- **Java, Kotlin, Scala, C#, Swift, Ruby, and PHP:** by class or type name, when only one file can match. Ruby and PHP `require` lines too.
- **C, C++, Objective-C, Dart, Lua, Haskell, Zig, Solidity, GDScript, shell, and Protocol Buffers:** included or imported files.
- **Other languages**, such as Elixir, R, and Julia, are listed without links.
- **Imports:** `import`, `export … from`, `import()`, and `require()` with a literal path, `import.meta.glob`, workers located with `new URL`, stylesheet imports, and scripts and styles loaded by HTML pages.
- **Aliases:** `paths` and `baseUrl` from `tsconfig.json` or `jsconfig.json`, `alias` entries written as paths in Vite, webpack, and similar configs, `package.json` `imports`, workspace packages including their `exports`, and the usual meaning of `@/`, `~/`, and `$lib`.
- **Routes:** route files in Next.js, Nuxt, SvelteKit, and Astro (each needs its package in `package.json`, except Next.js `app` folders); routes with literal paths in React Router, Vue Router, Angular, and TanStack Router; Express-style handlers; and literal routes in Flask, FastAPI, Django, Go routers, Spring, ASP.NET, Laravel, Slim, Sinatra, Axum, and Actix. Handlers are shown without the prefix their router is mounted under.
- **Tests and scripts:** test file names and folders, and scripts from the root `package.json`.

Current limits: imports and exports are found by matching source text, so this is an orientation aid, not a compiler or complete static analyzer. Computed import paths, macro-generated code, components that a framework registers automatically, and runtime behavior are not resolved. Tests are never run. Projects are capped at 3,000 source files and 40 MB of source. When a project is over the file limit, images and data are left out first, then documents.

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
- **IndexedDB** for keeping the open project in the browser between visits.
- No application backend, server database, authentication, or telemetry.

The analyzer matches source text and intentionally does not claim semantic or runtime understanding of the project.
