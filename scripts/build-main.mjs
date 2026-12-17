import { build } from 'esbuild'
await build({ entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.mjs', bundle: true, platform: 'node', format: 'esm', packages: 'external' })
await build({ entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs', bundle: true, platform: 'node', format: 'cjs', external: ['electron'] })
if (process.platform === 'win32') {
  await build({ entryPoints: ['electron/pi-process-worker.ts'], outfile: 'dist-electron/pi-process-worker.mjs', bundle: true, platform: 'node', format: 'esm', packages: 'external' })
  await import('./build-job-helper.mjs')
}
