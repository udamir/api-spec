import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const vendor = (p: string) => resolve(import.meta.dirname, 'vendor', p)

/*
 * The forked qubership-apihub packages are consumed as source: no per-package build, no nx, no storybook.
 * The table mirrors the "paths" of the upstream api-doc-viewer tsconfig plus the sibling workspace packages.
 */
const aliases: Record<string, string> = {
  '@netcracker/qubership-apihub-api-doc-viewer': vendor('api-doc-viewer/src'),
  '@apihub/builders': vendor('api-doc-viewer/src/builders'),
  '@apihub/components': vendor('api-doc-viewer/src/components'),
  '@apihub/constants': vendor('api-doc-viewer/src/consts'),
  '@apihub/contexts': vendor('api-doc-viewer/src/contexts'),
  '@apihub/hooks': vendor('api-doc-viewer/src/hooks'),
  '@apihub/types': vendor('api-doc-viewer/src/types'),
  '@apihub/utils': vendor('api-doc-viewer/src/utils'),
  '@netcracker/qubership-apihub-api-data-model': vendor('api-data-model/src'),
  '@apihub/api-data-model': vendor('api-data-model/src'),
  '@netcracker/qubership-apihub-api-state-model': vendor('api-state-model/src'),
  '@netcracker/qubership-apihub-next-data-model': vendor('next-data-model/src'),
  '@apihub/next-data-model': vendor('next-data-model/src'),
  '@netcracker/qubership-apihub-api-diff': vendor('api-diff/src'),
  '@netcracker/qubership-apihub-api-unifier': vendor('api-unifier/src'),
  '@netcracker/qubership-apihub-json-crawl': vendor('json-crawl/src'),
  '@netcracker/qubership-apihub-graphapi': vendor('graphapi/src'),
  '@netcracker/qubership-apihub-ddlapi': vendor('ddlapi/src'),
}

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { alias: aliases },
  server: { port: 5199, strictPort: false },
  build: { chunkSizeWarningLimit: 4000, sourcemap: false },
})
