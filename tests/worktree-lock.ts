import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { acquireRepositoryLock, LOCK_FILE, processStart, RepositoryBusyError } from '../electron/worktree-lock'

const base = await mkdtemp(path.join(tmpdir(), 'cas-worktree-lock-test-'))
const dir = path.join(base, '.git'); await mkdir(dir)
const lockPath = path.join(dir, LOCK_FILE)
const busy = (work: Promise<unknown>) => assert.rejects(work, error => error instanceof RepositoryBusyError)

try {
  // Atomic acquisition: a second attempt cannot take a live lock, and releasing frees it.
  const first = await acquireRepositoryLock(dir)
  await busy(acquireRepositoryLock(dir, { waitMs: 200 }))
  await first(); assert(!existsSync(lockPath))
  await (await acquireRepositoryLock(dir, { waitMs: 200 }))()

  // Only a provably gone owner loses its lock. A dead pid does; a live owner never does, however old the lock is.
  const holderFile = (value: object) => writeFile(lockPath, JSON.stringify({ at: Date.now(), token: 'otro', ...value }))
  const now = Date.now()
  await holderFile({ pid: 2_000_000_000, startedAt: now })
  await (await acquireRepositoryLock(dir, { waitMs: 500 }))(); assert(!existsSync(lockPath), 'Un bloqueo de un proceso inexistente se retoma')

  const living = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' })
  try {
    await new Promise(done => setTimeout(done, 300))
    const realStart = await processStart(living.pid!)
    assert(typeof realStart === 'number', 'En esta plataforma se puede leer la hora de inicio de un proceso: ' + String(realStart))
    // A legitimate operation that runs for hours still owns its lock: age alone never makes it recoverable.
    await holderFile({ pid: living.pid, startedAt: realStart, at: Date.now() - 5 * 60 * 60_000 })
    await busy(acquireRepositoryLock(dir, { waitMs: 400 })); assert(existsSync(lockPath), 'El bloqueo antiguo de un propietario vivo no se recupera')
    assert((await readFile(lockPath, 'utf8')).includes('"token":"otro"'))
    // ...also with several processes trying at the same time.
    const attempts = await Promise.allSettled([1, 2, 3, 4].map(() => acquireRepositoryLock(dir, { waitMs: 300 })))
    assert(attempts.every(item => item.status === 'rejected' && item.reason instanceof RepositoryBusyError)); assert(existsSync(lockPath))
    // The same pid with a different process start time is a reused pid: that owner is gone.
    await holderFile({ pid: living.pid, startedAt: realStart - 24 * 60 * 60_000 })
    await (await acquireRepositoryLock(dir, { waitMs: 500 }))(); assert(!existsSync(lockPath), 'Un pid reutilizado por otro proceso no retiene el bloqueo')
  } finally { living.kill() }

  // Anything that cannot be established with certainty is a refusal, not a takeover.
  const unknownOwner = async () => 'unknown' as const
  await holderFile({ pid: process.pid, startedAt: now - 10 * 60 * 60_000, at: now - 10 * 60 * 60_000 })
  await busy(acquireRepositoryLock(dir, { waitMs: 300, processStart: unknownOwner })); assert(existsSync(lockPath), 'Sin poder comprobar al propietario no se recupera')
  await holderFile({ pid: process.pid })
  await busy(acquireRepositoryLock(dir, { waitMs: 300 })); assert(existsSync(lockPath), 'Un bloqueo sin hora de inicio de un proceso vivo no se recupera')
  await holderFile({ pid: 2_000_000_000 })
  await busy(acquireRepositoryLock(dir, { waitMs: 300 })); assert(existsSync(lockPath), 'Sin hora de inicio registrada tampoco se recupera, ni siquiera de un pid inexistente')
  await writeFile(lockPath, '')
  const old = new Date(Date.now() - 60 * 60_000); await utimes(lockPath, old, old)
  await busy(acquireRepositoryLock(dir, { waitMs: 300 })); assert(existsSync(lockPath), 'Un archivo ilegible no se borra solo por ser antiguo')
  await rm(lockPath)

  // A holder whose lock was taken over cannot delete the new owner's lock when it releases late.
  const slow = await acquireRepositoryLock(dir)
  await writeFile(lockPath, JSON.stringify({ pid: process.pid, at: Date.now(), token: 'nuevo-dueño' }))
  await slow(); assert(existsSync(lockPath) && (await readFile(lockPath, 'utf8')).includes('nuevo-dueño'))
  await rm(lockPath)

  // Real processes competing, including all of them racing to take over the same abandoned lock: never two inside at once.
  const bundle = path.join(base, 'lock-bundle.mjs')
  await build({ entryPoints: [path.join(import.meta.dirname ?? '.', '..', 'electron', 'worktree-lock.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'esm', packages: 'external' }).catch(async () => {
    await build({ entryPoints: ['electron/worktree-lock.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'esm', packages: 'external' })
  })
  const log = path.join(base, 'secciones.log')
  const child = path.join(base, 'child.mjs')
  await writeFile(child, `import { appendFile } from 'node:fs/promises'
import { acquireRepositoryLock } from ${JSON.stringify(pathToFileURL(bundle).href)}
const [dir, log, id] = process.argv.slice(2)
for (let n = 0; n < 8; n++) {
  const release = await acquireRepositoryLock(dir, { waitMs: 30000 })
  await appendFile(log, 'entra ' + id + '\\n'); await new Promise(done => setTimeout(done, 15)); await appendFile(log, 'sale ' + id + '\\n')
  await release()
}
`)
  const race = async (abandoned: boolean) => {
    await rm(log, { force: true }); await writeFile(log, '')
    if (abandoned) await writeFile(lockPath, JSON.stringify({ pid: 2_000_000_000, startedAt: Date.now(), at: Date.now(), token: 'abandonado' }))
    await Promise.all([1, 2, 3, 4, 5].map(id => new Promise<void>((resolve, reject) => {
      const proc = spawn(process.execPath, [child, dir, log, String(id)], { stdio: 'inherit' })
      proc.once('exit', code => code === 0 ? resolve() : reject(new Error('El proceso hijo falló: ' + code)))
    })))
    const lines = (await readFile(log, 'utf8')).split('\n').filter(Boolean)
    assert.equal(lines.length, 5 * 8 * 2)
    for (let n = 0; n < lines.length; n += 2) assert.equal(lines[n]!.replace('entra', 'sale'), lines[n + 1], 'Dos procesos estuvieron dentro a la vez: ' + lines.slice(Math.max(0, n - 2), n + 4).join(' | '))
    assert(!existsSync(lockPath) && !existsSync(lockPath + '.takeover'))
  }
  await race(false)
  await race(true)
  console.log('E4.4.2: bloqueo entre procesos (atómico, obsoletos, PID reutilizado y carrera de recuperación) OK.')
} finally {
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
