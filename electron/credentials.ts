import { safeStorage } from 'electron'
import { readFile, rename, writeFile } from 'node:fs/promises'
import type { Credential, CredentialStore } from '@earendil-works/pi-ai'

export async function readJson<T>(file: string, missing: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing
    throw error
  }
}

export async function atomicWrite(file: string, data: string | Buffer) {
  await writeFile(file + '.tmp', data, { mode: 0o600 })
  await rename(file + '.tmp', file)
}

/** Pi owns the flows and credential format. This store supplies DPAPI persistence. */
export function encryptedCredentials(file: string): CredentialStore {
  const entries = new Map<string, Credential>()
  const loaded = (async () => {
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Secure storage unavailable')
    const encrypted = await readFile(file).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (encrypted) {
      let decrypted = await safeStorage.decryptStringAsync(encrypted)
      if (decrypted.shouldReEncrypt) {
        decrypted = await safeStorage.decryptStringAsync(encrypted)
        await atomicWrite(file, await safeStorage.encryptStringAsync(decrypted.result))
      }
      const stored: [string, Credential][] = JSON.parse(decrypted.result)
      for (const [id, value] of stored) entries.set(id, value)
    }
  })()
  let chain = loaded
  const update = <T>(fn: (next: Map<string, Credential>) => Promise<T>, signal?: AbortSignal) => {
    const work = chain.then(async () => {
      await loaded
      signal?.throwIfAborted()
      const next = new Map(entries)
      const result = await fn(next)
      if (next.size !== entries.size || [...next].some(([id, value]) => entries.get(id) !== value)) {
        await atomicWrite(file, await safeStorage.encryptStringAsync(JSON.stringify([...next])))
        entries.clear()
        for (const [id, value] of next) entries.set(id, value)
      }
      return result
    })
    chain = work.then(() => {}, () => {})
    return work
  }
  return {
    async read(id) { await loaded; return entries.get(id) },
    async list() { await loaded; return [...entries].map(([providerId, entry]) => ({ providerId, type: entry.type })) },
    modify: (id, fn, options) => update(async next => {
      const credential = await fn(next.get(id))
      if (credential) next.set(id, credential)
      return next.get(id)
    }, options?.signal),
    delete: (id, options) => update(async next => { next.delete(id) }, options?.signal),
  }
}
