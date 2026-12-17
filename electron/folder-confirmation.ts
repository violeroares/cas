import { randomUUID } from 'node:crypto'
import type { FolderTrustChallenge } from '../src/environment-contract'
import { record } from '../src/persistence-contract'

/** Only a currently pending Main-issued challenge can resolve a selection. */
export function folderConfirmation() {
  let pending: { token: string; chat?: true; resolve: (accepted: boolean | 'temporary') => void } | undefined

  const cancel = () => {
    const active = pending
    pending = undefined
    active?.resolve(false)
  }

  function request(path: string, notify: (challenge: FolderTrustChallenge) => void, chat?: true): Promise<boolean | 'temporary'> {
    if (pending) return Promise.resolve(false)
    return new Promise(resolve => {
      const token = randomUUID()
      pending = { token, resolve, chat }
      try { notify({ token, path, ...(chat ? { chat } : {}) }) } catch { cancel() }
    })
  }
  return {
    request(path: string, notify: (challenge: FolderTrustChallenge) => void): Promise<boolean> {
      return request(path, notify).then(value => value === true)
    },
    requestChat(path: string, notify: (challenge: FolderTrustChallenge) => void) { return request(path, notify, true) },

    respond(value: unknown): boolean {
      const response = record(value)
      if (!pending || !Object.keys(response).every(key => ['token', 'accept', 'temporary'].includes(key)) || !Object.hasOwn(response, 'token') ||
          !Object.hasOwn(response, 'accept') || response.token !== pending.token || typeof response.accept !== 'boolean' || (response.temporary !== undefined && (response.temporary !== true || !pending.chat || !response.accept))) return false
      const active = pending
      pending = undefined
      active.resolve(response.temporary === true ? 'temporary' : response.accept)
      return true
    },
    cancel,
  }
}
