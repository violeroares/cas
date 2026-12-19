import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Vendor chunks by weight and by how often they change. Dependencies only point one way
// (markdown -> react, katex, highlight), so no chunk imports back from another.
function vendorChunk(id: string) {
  // Rollup's CommonJS helpers are shared with React: keeping them together avoids a cycle.
  if (id.includes('commonjsHelpers')) return 'react'
  const name = id.replace(/\\/g, '/').match(/.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]
  if (!name) return
  if (name === 'react' || name === 'react-dom' || name === 'scheduler') return 'react'
  if (name === 'katex') return 'katex'
  if (name === 'highlight.js' || name === 'lowlight') return 'highlight'
  return 'markdown'
}

export default defineConfig({ base: './', plugins: [react()], server: { port: 5173, strictPort: true }, build: { outDir: 'dist', rollupOptions: { output: { manualChunks: vendorChunk } } } })
