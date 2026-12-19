import type { OperationClass } from './operation-classifier'

/**
 * Permisos 2.2: the policy that turns what a PowerShell command was proven to do (its operation class) and the session's mode into a decision.
 * It is a pure function: no state, no grants. Pressing "Permitir" authorizes that one call and nothing else; nothing here remembers it.
 *
 *            R      E      B      G1     T      I      G2     X      O      U      P
 * Manual     allow  ask    ask    ask    ask    ask    ask    ask    ask    ask    block   (verified reads only; the native read tools too)
 * Aceptar    allow  allow  allow  ask    ask    ask    ask    ask    ask    ask    block
 * Automático allow  allow  allow  allow  ask*   ask    ask    ask    ask    ask    block   (G1 only once the repository checks pass)
 * * T (tests and builds) runs unattended in Automático when it is a verified routine run, or when an explicit grant covers that exact run; otherwise it asks.
 * Plan       allow  block  block  block  block  block  block  block  block  block  block   (only verified reads; never an authorization card)
 *
 * `P` (Git metadata, worktrees of CAS, CAS data) is a hard block in every mode: no authorization turns it into permission.
 * The class says what was proven, not what the system would allow: this is not a sandbox, and a command that runs project code (T) stays `ask`.
 */
export type PermissionMode = 'Manual' | 'Aceptar ediciones' | 'Automático' | 'Plan'
export type Decision = 'allow' | 'ask' | 'block'

export const RESERVED_BLOCK_REASON = 'Esa operación modifica datos reservados (metadatos de Git, worktrees de CAS o datos internos) y no se puede autorizar desde aquí. No lo intentes por otra vía: pedile al usuario que lo haga él mismo si realmente hace falta.'
export const PLAN_BLOCK_REASON = 'En Planificación solo se ejecutan lecturas verificadas y este comando no lo es (escribe, ejecuta programas o no se pudo verificar). No lo intentes por otra vía: proponé el plan y pedile al usuario que cambie de modo si hay que ejecutarlo.'

const FREE: ReadonlySet<OperationClass> = new Set(['R', 'E', 'B'])
/** Local Git that records work (add, commit, branch creation and change) is unattended in Automático only. Whether a given command qualifies is decided before, by the repository checks. */
const FREE_AUTOMATIC: ReadonlySet<OperationClass> = new Set(['R', 'E', 'B', 'G1'])

/** What to do with a PowerShell command of class `operation` in `mode`. */
/**
 * `verified`: the run has a verifiable plan and is a routine test, build or check (see `runner-plan`): "Automático" runs it without a further grant.
 * `granted`: an explicit grant (a wider scope the user chose on purpose, see `execution-grants`) covers this exact test or build run. It only matters for T in Automático;
 * it never applies to anything else, and it is never set by pressing Permitir.
 */
export function decidePowerShell(mode: PermissionMode, operation: OperationClass, options: { granted?: boolean; verified?: boolean; saved?: boolean } = {}): { decision: Decision; reason?: string } {
  if (operation === 'P') return { decision: 'block', reason: RESERVED_BLOCK_REASON }
  if (mode === 'Plan') return operation === 'R' ? { decision: 'allow' } : { decision: 'block', reason: PLAN_BLOCK_REASON }
  // `saved`: the user chose "Permitir siempre" for this exact command in this project. It answers a question; it never lifts a block (both are above).
  if (options.saved === true) return { decision: 'allow' }
  if (mode === 'Manual') return { decision: operation === 'R' ? 'allow' : 'ask' }
  if (mode === 'Automático' && operation === 'T' && (options.verified === true || options.granted === true)) return { decision: 'allow' }
  return { decision: (mode === 'Automático' ? FREE_AUTOMATIC : FREE).has(operation) ? 'allow' : 'ask' }
}
