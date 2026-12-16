import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'

// El CSS de KaTeX se importa por nombre de paquete y debe excluirse también de la prueba en Node.
const noCss = {
  name: 'no-css',
  setup(builder) {
    builder.onResolve({ filter: /\.css$/ }, () => ({ path: 'styles', namespace: 'no-css' }))
    builder.onLoad({ filter: /.*/, namespace: 'no-css' }, () => ({ contents: '' }))
  },
}
const entry = 'dist-electron/markdown-test.mjs'
await build({ entryPoints: ['tests/markdown.tsx'], outfile: entry, bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', packages: 'external', plugins: [noCss] })
const test = spawnSync(process.execPath, [entry], { stdio: 'inherit' })
if (test.error) throw test.error
process.exitCode = test.status ?? 1
