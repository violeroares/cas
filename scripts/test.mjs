import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'
import electron from 'electron'

const entry = 'dist-electron/catalog-test.mjs'
await build({ entryPoints: ['tests/catalog.ts'], outfile: entry, bundle: true, platform: 'node', format: 'esm', packages: 'external' })

// Keep only operating-system variables needed by Electron, with no ambient provider keys.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|TEMP|TMP|APPDATA|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|USERNAME|OS|COMSPEC)$/i.test(key)))
const test = spawnSync(electron, [entry], { stdio: 'inherit', env, timeout: 90000 })
if (test.error) throw test.error
process.exitCode = test.status ?? 1
