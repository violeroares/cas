import { mentionsGit } from './git-read-policy'

/**
 * Deterministic guard for branch changes (E4.3.4) and commits (E4.3.5), built on Pi's `beforeToolCall` / `afterToolCall` hooks.
 *
 * Once a command that tries to change branch or to commit fails (Git refused it, a hook failed) or is denied by the user, the rest of that run is locked:
 * the agent can only read. Editing files, changing Git configuration, disabling hooks, discarding or stashing changes or trying
 * other git options to get around the refusal all need a new explicit request from the user, which starts a new run with a new guard.
 * Detection is by the command's text, so a script, alias or program that runs Git indirectly is not recognized.
 */
/** `git [options] <one of the subcommands>`: the subcommand comes right after git and its own options, so `git log --grep commit` does not count. */
const runsGitSubcommand = (command: string, names: string): boolean =>
  new RegExp('(?:^|[^A-Za-z0-9_.-])git(?:\\.exe)?["\']?\\s+(?:-\\S+\\s+(?:[^-\\s]\\S*\\s+)?)*(?:' + names + ')(?![A-Za-z0-9_-])', 'i').test(command)
export const isBranchChangeCommand = (command: string): boolean => mentionsGit(command) && runsGitSubcommand(command, 'switch|checkout')

export const isCommitCommand = (command: string): boolean => mentionsGit(command) && runsGitSubcommand(command, 'commit')

export const COMMIT_LOCK_REASON = 'El commit no se completó. No edites archivos, no cambies la configuración de Git, no desactives hooks ni pruebes otras opciones u operaciones de escritura para resolverlo: explicale el motivo al usuario y esperá una nueva instrucción suya.'
export const BRANCH_LOCK_REASON = 'El cambio de rama no se completó. No edites archivos, no descartes ni guardes cambios, no hagas commits ni pruebes otras opciones de Git para resolverlo: explicale el motivo al usuario y esperá una nueva instrucción suya.'

const READ_TOOLS = new Set(['read', 'find', 'ls'])

export function branchGuard() {
  let locked: string | undefined
  return {
    get locked() { return !!locked },
    /** Records the outcome of a command. A refused or denied branch change locks the run. */
    settle(name: string, command: string, failed: boolean) {
      if (name !== 'powershell' || !failed || locked) return
      if (isBranchChangeCommand(command)) locked = BRANCH_LOCK_REASON
      else if (isCommitCommand(command)) locked = COMMIT_LOCK_REASON
    },
    /** Returns the block reason when the run is locked and the call is not verifiably read-only. */
    async check(name: string, command: string, readOnly: () => Promise<boolean>): Promise<string | undefined> {
      if (!locked || READ_TOOLS.has(name)) return undefined
      if (name === 'powershell' && command && await readOnly()) return undefined
      return locked
    },
  }
}
