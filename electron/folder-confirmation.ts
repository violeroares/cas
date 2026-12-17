import { randomUUID } from 'node:crypto'
import type { FolderTrustChallenge } from '../src/environment-contract'
import { record } from '../src/persistence-contract'

/** Only a currently pending Main-issued challenge can resolve a selection. */
export function folderConfirmation() {
  let pending: { token: string; resolve: (accepted: boolean) => void } | undefined

  const cancel = () => {
    const active = pending
    pending = undefined
    active?.resolve(false)
  }

  return {
    request(path: string, notify: (challenge: FolderTrustChallenge) => void): Promise<boolean> {
      if (pending) return Promise.resolve(false)
      return new Promise(resolve => {
        const token = randomUUID()
        pending = { token, resolve }
        try { notify({ token, path }) } catch { cancel() }
      })
    },
    respond(value: unknown): boolean {
      const response = record(value)
      if (!pending || Object.keys(response).length !== 2 || !Object.hasOwn(response, 'token') ||
          !Object.hasOwn(response, 'accept') || response.token !== pending.token || typeof response.accept !== 'boolean') return false
      const active = pending
      pending = undefined
      active.resolve(response.accept)
      return true
    },
    cancel,
  }
}
