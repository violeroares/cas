import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { CredentialStore } from '@earendil-works/pi-ai'
import { SecurityRejection } from './security-rejection'

const sensitiveName = /(?:secret|token|password|passphrase|credential|api[_-]?key|access[_-]?key|private[_-]?key)/i
const marker = Buffer.from('[REDACTADO]')

function comparable(value: string) {
  const normalized = path.resolve(value)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

/** Main owns the private profile and the same credential store used by ModelRuntime. */
export function executionProtection(profile: string, credentialStore?: () => CredentialStore, casHome?: string) {
  const protectedRoot = path.resolve(profile)
  function inside(target: string, root: string) {
    const relative = path.relative(comparable(root), comparable(target))
    return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
  }
  /**
   * The folder of CAS in the user's home (`.cas`) is CAS's own: everything in it is internal except the directory of a session, which is where that
   * session works. Another session's directory is not in the scope of this one.
   */
  const casRoot = casHome ? path.resolve(casHome) : undefined
  const internalCas = (target: string) => {
    if (!casRoot || !inside(target, casRoot)) return false
    const parts = path.relative(comparable(casRoot), comparable(target)).split(path.sep).filter(Boolean)
    return !(parts[0] === 'sessions' && parts.length >= 2)
  }
  const protectedPath = (target: string) => {
    if (inside(target, protectedRoot) || internalCas(target)) return true
    // A profile can itself be redirected. Check its current canonical location as well.
    try { return inside(target, realpathSync(protectedRoot)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
  }
  return {
    protectedPath,
    assertPath(target: string) {
      if (protectedPath(target)) throw new SecurityRejection('Acceso a datos internos de CAS denegado.')
    },
    async secrets(): Promise<string[]> {
      const values = new Set<string>()
      const add = (value: unknown) => { if (typeof value === 'string' && value) values.add(value) }
      for (const [name, value] of Object.entries(process.env)) if (sensitiveName.test(name)) add(value)
      const store = credentialStore?.()
      if (store) {
        for (const { providerId } of await store.list()) {
          const entry = await store.read(providerId)
          if (entry?.type === 'api_key') {
            add(entry.key)
            for (const [name, value] of Object.entries(entry.env ?? {})) if (sensitiveName.test(name)) add(value)
          } else if (entry?.type === 'oauth') {
            add(entry.access); add(entry.refresh)
            for (const [name, value] of Object.entries(entry)) if (sensitiveName.test(name)) add(value)
          }
        }
      }
      return [...values]
    },
  }
}

export type ExecutionProtection = ReturnType<typeof executionProtection>

/** Only explicit OS/tool variables; use the host PATH, without Pi's implicit extra bin directory. */
export function toolEnvironment(env: NodeJS.ProcessEnv, protection: ExecutionProtection): NodeJS.ProcessEnv {
  const allowed = /^(PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|TEMP|TMP|APPDATA|LOCALAPPDATA|USERPROFILE|HOMEDRIVE|HOMEPATH|USERNAME|OS|COMSPEC|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|PSMODULEPATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i
  const result = Object.fromEntries(Object.entries(env).filter(([key]) => allowed.test(key)))
  if (process.platform === 'win32') {
    const usablePath = (entry: string) => {
      if (!/^[A-Za-z]:[\\/]/.test(entry) || protection.protectedPath(entry)) return false
      try { return !protection.protectedPath(realpathSync(entry)) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true; return false }
    }
    for (const key of Object.keys(result).filter(key => /^(PATH|PSMODULEPATH)$/i.test(key))) {
      result[key] = (result[key] ?? '').split(';').map(entry => entry.trim().replace(/^"(.*)"$/, '$1'))
        .filter(usablePath).join(';')
    }
    for (const key of Object.keys(result).filter(key => /^(TEMP|TMP)$/i.test(key))) {
      if (result[key] && !usablePath(result[key]!)) throw new Error('Directorio temporal de ejecución no disponible.')
    }
  }
  return result
}

/** Exact UTF-8 matching before Pi's output accumulator, including matches split across chunks. */
export function outputRedactor(secrets: readonly string[], emit: (data: Buffer) => void) {
  const patterns = [...new Set(secrets.filter(Boolean))].map(value => Buffer.from(value)).sort((a, b) => b.length - a.length)
  let pending = Buffer.alloc(0)
  function flush(final: boolean) {
    let end = pending.length
    // Retain only an actual possible secret prefix, so normal output streams immediately.
    if (!final) for (const pattern of patterns) {
      const earliest = Math.max(0, pending.length - pattern.length + 1)
      let start = pending.indexOf(pattern.subarray(0, 1), earliest)
      while (start >= 0 && start < end) {
        if (pending.subarray(start).equals(pattern.subarray(0, pending.length - start))) { end = start; break }
        start = pending.indexOf(pattern.subarray(0, 1), start + 1)
      }
    }
    let cursor = 0
    while (cursor < end) {
      let next = end, length = 0
      for (const pattern of patterns) {
        const found = pending.indexOf(pattern, cursor)
        if (found >= 0 && found < next) { next = found; length = pattern.length }
      }
      if (next > cursor) emit(pending.subarray(cursor, next))
      if (length) emit(marker)
      cursor = next + length
    }
    pending = Buffer.from(pending.subarray(cursor))
  }
  return {
    append(chunk: Buffer) {
      if (!patterns.length) { emit(chunk); return }
      pending = Buffer.concat([pending, chunk]); flush(false)
    },
    finish() { flush(true) },
  }
}

export function redactText(value: string, secrets: readonly string[]) {
  const chunks: Buffer[] = []
  const redactor = outputRedactor(secrets, chunk => chunks.push(chunk))
  redactor.append(Buffer.from(value)); redactor.finish()
  return Buffer.concat(chunks).toString('utf8')
}

/** Native Pi result objects are JSON-shaped; preserve image bytes and ordinary file contents. */
export function redactToolResult<T>(value: T, secrets: readonly string[]): T {
  if (!secrets.length) return value
  const redact = (entry: unknown): unknown => {
    if (typeof entry === 'string') return redactText(entry, secrets)
    if (Array.isArray(entry)) return entry.map(redact)
    if (entry && typeof entry === 'object') {
      const object = entry as Record<string, unknown>
      return Object.fromEntries(Object.entries(object).map(([key, item]) => [key, key === 'type' || key === 'mimeType' || object.type === 'image' && key === 'data' ? item : redact(item)]))
    }
    return entry
  }
  return redact(value) as T
}
