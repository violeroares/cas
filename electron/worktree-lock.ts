import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { open, readFile, stat, unlink } from 'node:fs/promises'
import path from 'node:path'

/**
 * Cross-process lock for CAS's own operations on one repository's shared Git directory.
 *
 * Acquiring is atomic: the lock is a file created with the exclusive flag (`wx`), so only one process can create it. The file records the owner's
 * pid, the time the owner process started and a random token.
 *
 * A lock is NEVER recovered because of its age: an operation that legitimately takes long keeps its lock for as long as its process lives. It is
 * recovered only when the original owner is proven gone, which requires both of:
 *  - the pid no longer exists, or
 *  - the pid exists but its process started at a different time than the one recorded (the pid was reused by an unrelated process).
 * The start time of a pid is read from the operating system (PowerShell on Windows, `/proc` on Linux, `ps` elsewhere). When the owner cannot be
 * determined with certainty (the query fails or is denied, the file is unreadable or has no start time) the answer is `repository-busy`, never a takeover.
 *
 * The takeover itself is serialized with a second exclusive file and re-reads the lock first, so two processes that judged the same lock abandoned
 * cannot both remove it and a lock created in between is never removed. Releasing removes the file only if it still carries our token.
 *
 * This coordinates CAS with CAS. Git operations from other programs do not know this file; against them the protection is Git's own atomic locking
 * (ref and index locks, exclusive creation of each worktree's administrative directory) plus the verification and rollback of every CAS operation.
 */
export const LOCK_FILE = 'cas-worktrees.lock'
const TOLERANCE_MS = 5_000
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
interface Holder { pid: number; startedAt: number; at: number; token: string }
export type OwnerStatus = 'running' | 'gone' | 'unknown'
/** The process start time in ms since the epoch, `'gone'` when the pid does not exist, `'unknown'` when it cannot be established. */
export type ProcessStart = (pid: number) => Promise<number | 'gone' | 'unknown'>

const parse = (raw: string): Partial<Holder> | undefined => {
  try { const value = JSON.parse(raw) as Partial<Holder>; return value && typeof value.pid === 'number' && typeof value.token === 'string' ? value : undefined } catch { return undefined }
}
const ownStart = () => Math.round(Date.now() - process.uptime() * 1000)

function output(executable: string, args: string[], timeoutMs = 10_000): Promise<string | undefined> {
  return new Promise(resolve => {
    let child: ReturnType<typeof spawn>
    try { child = spawn(executable, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'], cwd: process.platform === 'win32' ? process.env.SystemRoot ?? 'C:\\Windows' : '/' }) } catch { resolve(undefined); return }
    let text = ''
    const timer = setTimeout(() => { child.kill(); resolve(undefined) }, timeoutMs)
    child.stdout!.on('data', (chunk: Buffer) => { if (text.length < 4096) text += chunk.toString('utf8') })
    child.once('error', () => { clearTimeout(timer); resolve(undefined) })
    child.once('close', code => { clearTimeout(timer); resolve(code === 0 ? text.trim() : undefined) })
  })
}

/** Default start-time lookup. A pid that does not exist is certain (`ESRCH`); anything the OS will not tell us is `'unknown'`. */
export const processStart: ProcessStart = async pid => {
  try { process.kill(pid, 0) } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ESRCH') return 'gone'
    if (code !== 'EPERM') return 'unknown'
  }
  if (pid === process.pid) return ownStart()
  if (process.platform === 'win32') {
    // Absolute path, never searched on PATH or in the working directory.
    const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const text = await output(shell, ['-NoProfile', '-NonInteractive', '-Command',
      `try { (Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o') } catch { if ($_.CategoryInfo.Category -eq 'ObjectNotFound') { 'GONE' } else { 'UNKNOWN' } }`])
    if (text === 'GONE') return 'gone'
    const time = text ? Date.parse(text) : NaN
    return Number.isFinite(time) ? time : 'unknown'
  }
  if (process.platform === 'linux') {
    try {
      const stat = await readFile(`/proc/${pid}/stat`, 'utf8'), boot = /^btime (\d+)/m.exec(await readFile('/proc/stat', 'utf8'))
      const ticks = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19])
      return boot && Number.isFinite(ticks) ? Number(boot[1]) * 1000 + (ticks / 100) * 1000 : 'unknown'
    } catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'gone' : 'unknown' }
  }
  const text = await output('/bin/ps', ['-o', 'lstart=', '-p', String(pid)])
  const time = text ? Date.parse(text) : NaN
  return Number.isFinite(time) ? time : 'unknown'
}

export class RepositoryBusyError extends Error { constructor() { super('Otra operación de worktrees está en curso en este repositorio, o no se pudo comprobar que su propietario haya terminado.'); this.name = 'RepositoryBusyError' } }

/** `running` and `unknown` both keep the lock; only `gone` allows a takeover. */
export async function lockOwner(holder: Partial<Holder> | undefined, lookup: ProcessStart = processStart): Promise<OwnerStatus> {
  if (!holder || typeof holder.pid !== 'number' || typeof holder.startedAt !== 'number') return 'unknown'
  const start = await lookup(holder.pid)
  if (start === 'gone') return 'gone'
  if (start === 'unknown') return 'unknown'
  return Math.abs(start - holder.startedAt) <= TOLERANCE_MS ? 'running' : 'gone' // a different start time means the pid now belongs to another process
}

export async function acquireRepositoryLock(commonDir: string, options: { waitMs?: number; processStart?: ProcessStart } = {}): Promise<() => Promise<void>> {
  const waitMs = options.waitMs ?? 5_000
  const file = path.join(commonDir, LOCK_FILE), guard = file + '.takeover'
  const deadline = Date.now() + waitMs
  const token = randomUUID()
  for (;;) {
    try {
      const handle = await open(file, 'wx')
      try { await handle.writeFile(JSON.stringify({ pid: process.pid, startedAt: ownStart(), at: Date.now(), token } satisfies Holder)) } finally { await handle.close() }
      return async () => {
        const current = await readFile(file, 'utf8').catch(() => undefined)
        if (current && parse(current)?.token === token) await unlink(file).catch(() => undefined)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    const raw = await readFile(file, 'utf8').catch(() => undefined)
    if (raw === undefined) continue // released meanwhile
    if (await lockOwner(parse(raw), options.processStart) === 'gone' && await takeOver(file, guard, raw)) continue
    if (Date.now() > deadline) throw new RepositoryBusyError()
    await sleep(50)
  }
}

/** Removes `file` only if it still holds exactly `expected`, holding the takeover guard while doing so. */
async function takeOver(file: string, guard: string, expected: string): Promise<boolean> {
  let handle
  try { handle = await open(guard, 'wx') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    // The guard is held for milliseconds; one that is old belongs to a crashed process.
    if (Date.now() - (await stat(guard).then(info => info.mtimeMs, () => Date.now())) > 30_000) await unlink(guard).catch(() => undefined)
    return false
  }
  try {
    const current = await readFile(file, 'utf8').catch(() => undefined)
    if (current === expected) { await unlink(file).catch(() => undefined); return true }
    return false
  } finally { await handle.close(); await unlink(guard).catch(() => undefined) }
}
