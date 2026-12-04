import { defineConfig } from 'vite'

// api-doc-viewer loads its comparison worker with new URL('./api-doc-viewer.worker.js', import.meta.url): Vite copies it as an asset
export default defineConfig({
  base: './',
  // api-doc-viewer is linked from its repository (../../api-doc-viewer) until a release has the changes bar component
  server: { port: 5210, fs: { allow: ['.', '../../api-doc-viewer'] } },
  worker: { format: 'es' },
  build: { target: 'es2022' },
  optimizeDeps: { exclude: ['api-doc-viewer'] },
})
