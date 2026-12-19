import type { WorktreeEligibility } from './worktree-contract'

/**
 * What a new Code session does about Worktree. Precedence, highest first:
 *  1. The user's explicit choice in this session's menu (on or off, and the base branch).
 *  2. The saved environment's own Worktree setting and base branch (when the session starts from that environment).
 *  3. The folder's Worktree preference in Configuración › Carpetas.
 *  4. Off, with the repository's current branch as the base.
 * Preferences only decide the starting values of a NEW session; Main ignores them for a conversation that is already linked. Whatever the choice,
 * a selection Main reports as ineligible stays off and says why: it never silently turns into a different mode.
 */
export interface WorktreeChoiceInput { eligibility: WorktreeEligibility | undefined; explicitOn?: boolean; explicitBase?: string; environmentBase?: string; environmentOn?: boolean; folderDefault?: boolean }
export interface WorktreeChoice { on: boolean; base?: string; blocked?: string; source: 'explicit' | 'environment' | 'folder' | 'default' }
export function chooseWorktree(input: WorktreeChoiceInput): WorktreeChoice {
  const source = input.explicitOn !== undefined ? 'explicit' : input.environmentOn ? 'environment' : input.folderDefault ? 'folder' : 'default'
  const wanted = input.explicitOn ?? (!!input.environmentOn || !!input.folderDefault)
  const eligibility = input.eligibility
  if (!eligibility) return { on: false, source }
  if (!eligibility.ok) return { on: false, blocked: eligibility.message, source }
  const { branches, current } = eligibility.repository
  const base = [input.explicitBase, input.environmentOn ? input.environmentBase : undefined, current ?? undefined].find(name => !!name && branches.includes(name)) ?? branches[0]
  return { on: wanted, base, source }
}
