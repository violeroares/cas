import { mentionsGit } from './git-read-policy'

/**
 * Deterministic guard for branch changes (E4.3.4), built on Pi's `beforeToolCall` / `afterToolCall` hooks.
 *
 * Once a command that tries to change branch fails (Git refused it) or is denied by the user, the rest of that run is locked:
 * the agent can only read. Editing files, discarding or stashing changes, committing or trying other git options to get
 * around the refusal all need a new explicit request from the user, which starts a new run with a new guard.
 */
export const isBranchChangeCommand = (command: string): boolean => mentionsGit(command) && /(?:^|[^A-Za-z0-9_-])(?:switch|checkout)(?![A-Za-z0-9_-])/i.test(command)

export const BRANCH_LOCK_REASON = 'El cambio de rama no se completó. No edites archivos, no descartes ni guardes cambios, no hagas commits ni pruebes otras opciones de Git para resolverlo: explicale el motivo al usuario y esperá una nueva instrucción suya.'

const READ_TOOLS = new Set(['read', 'find', 'ls'])

export function branchGuard() {
  let locked = false
  return {
    get locked() { return locked },
    /** Records the outcome of a command. A refused or denied branch change locks the run. */
    settle(name: string, command: string, failed: boolean) {
      if (name === 'powershell' && failed && isBranchChangeCommand(command)) locked = true
    },
    /** Returns the block reason when the run is locked and the call is not verifiably read-only. */
    async check(name: string, command: string, readOnly: () => Promise<boolean>): Promise<string | undefined> {
      if (!locked || READ_TOOLS.has(name)) return undefined
      if (name === 'powershell' && command && await readOnly()) return undefined
      return BRANCH_LOCK_REASON
    },
  }
}
