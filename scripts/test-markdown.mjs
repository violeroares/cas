import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'

// Los estilos no se necesitan en Node: cualquier import de CSS, propio o de una dependencia, se reemplaza por un módulo vacío.
const noCss = { name: 'no-css', setup(b) { b.onResolve({ filter: /\.css$/ }, args => ({ path: args.path, namespace: 'no-css' })); b.onLoad({ filter: /.*/, namespace: 'no-css' }, () => ({ contents: '' })) } }
const entry = 'dist-electron/markdown-test.mjs'
await build({ entryPoints: ['tests/markdown.tsx'], outfile: entry, bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', packages: 'external', plugins: [noCss] })
const test = spawnSync(process.execPath, [entry], { stdio: 'inherit' })
if (test.error) throw test.error
process.exitCode = test.status ?? 1
