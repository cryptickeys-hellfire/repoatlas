import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Three.js is about 600 kB on its own and loads lazily with the 3D map, so raise the warning just past it.
export default defineConfig({ plugins: [react()], build: { chunkSizeWarningLimit: 700 } })
