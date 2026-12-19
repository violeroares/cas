import assert from 'node:assert/strict'
import { idleWatchdog } from '../electron/idle-watchdog'
import { isReadOnlyCommand, type ParsedPowerShell } from '../electron/powershell-policy'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

// The silence timer fires only when nothing happens and nothing holds the run.
let fired = 0
const quiet = idleWatchdog(60, () => fired++)
await wait(120)
assert.equal(fired, 1, 'Sin actividad debe detectar el bloqueo')
quiet.stop()

// Activity keeps the run alive for much longer than the silence period (a long, legitimate run).
fired = 0
const active = idleWatchdog(80, () => fired++)
for (let i = 0; i < 8; i++) { await wait(30); active.touch() }
assert.equal(fired, 0, 'Con actividad continua no debe cancelar aunque supere el período')
active.stop()

// A tool, an authorization or preparation hold the timer; it restarts from the end of the hold, not from the beginning of the run.
fired = 0
const held = idleWatchdog(60, () => fired++)
held.hold('tool:1'); held.hold('approval:x')
await wait(200)
assert.equal(fired, 0, 'Una herramienta larga o una autorización pendiente no cuentan')
held.touch(); await wait(100)
assert.equal(fired, 0, 'Mientras haya algo reteniendo, la actividad no arma el temporizador')
held.release('tool:1'); await wait(100)
assert.equal(fired, 0, 'Con otra retención vigente tampoco corre')
held.release('approval:x'); await wait(30)
assert.equal(fired, 0, 'El período reinicia al liberar')
await wait(100)
assert.equal(fired, 1, 'Pasado el período sin actividad detecta el bloqueo real')
held.release('desconocida')
held.stop()

// Stopping (manual cancel or end of run) prevents any later firing.
fired = 0
const stopped = idleWatchdog(40, () => fired++)
stopped.stop(); await wait(100)
assert.equal(fired, 0)
stopped.hold('a'); stopped.release('a'); stopped.touch(); await wait(100)
assert.equal(fired, 0, 'Detenido no se vuelve a armar')

// Permisos, fase 1: forged trees. Property reads and redirections are only accepted in their verified shapes.
const get = { name: 'Get-Location', op: 'Unknown', resolved: { name: 'Get-Location', module: 'Microsoft.PowerShell.Management', type: 'Cmdlet' }, elements: [] }
const base = ['ScriptBlockAst', 'NamedBlockAst', 'PipelineAst', 'CommandAst', 'CommandExpressionAst', 'ParenExpressionAst']
const tree = (types: string[], extra: Partial<ParsedPowerShell> = {}): ParsedPowerShell => ({ errors: 0, types: [...base, ...types], commands: [get], ...extra })
const member = { invoke: false, static: false, name: 'Path', target: 'ParenExpressionAst' }
assert(isReadOnlyCommand(tree(['MemberExpressionAst'], { members: [member] })))
assert(!isReadOnlyCommand(tree(['MemberExpressionAst'])), 'Sin el detalle de la propiedad no se acepta')
assert(!isReadOnlyCommand(tree(['MemberExpressionAst'], { members: [] })))
for (const bad of [{ ...member, invoke: true }, { ...member, static: true }, { ...member, name: 'Delete' }, { ...member, name: null }, { ...member, target: 'VariableExpressionAst' }]) {
  assert(!isReadOnlyCommand(tree(['MemberExpressionAst'], { members: [member, bad] })), JSON.stringify(bad))
}
assert(!isReadOnlyCommand(tree(['InvokeMemberExpressionAst', 'MemberExpressionAst'], { members: [{ ...member, invoke: true }] })))
assert(isReadOnlyCommand(tree(['MergingRedirectionAst'], { redirects: [{ file: false, target: null }] })))
assert(isReadOnlyCommand(tree(['FileRedirectionAst'], { redirects: [{ file: true, target: '$null' }] })))
assert(isReadOnlyCommand(tree(['FileRedirectionAst'], { redirects: [{ file: true, target: '$NULL' }] })))
assert(!isReadOnlyCommand(tree(['FileRedirectionAst'], { redirects: [{ file: true, target: 'salida.txt' }] })))
assert(!isReadOnlyCommand(tree(['FileRedirectionAst'], { redirects: [{ file: true, target: '$null' }, { file: true, target: '$x' }] })))
assert(!isReadOnlyCommand(tree(['FileRedirectionAst'])))
// Set-Location only counts when it names the folder the command already runs in.
const cd = (value: string[]) => ({ name: 'cd', op: 'Unknown', resolved: { name: 'Set-Location', module: 'Microsoft.PowerShell.Management', type: 'Cmdlet' }, elements: value.map(v => ({ k: 's' as const, v, x: v })) })
const same = { sameDirectory: (value: string) => value === '.' }
assert(isReadOnlyCommand({ errors: 0, types: [...base, 'StringConstantExpressionAst'], commands: [cd(['.'])] }, () => false, same))
assert(!isReadOnlyCommand({ errors: 0, types: [...base, 'StringConstantExpressionAst'], commands: [cd(['..'])] }, () => false, same))
assert(!isReadOnlyCommand({ errors: 0, types: [...base, 'StringConstantExpressionAst'], commands: [cd(['.'])] }), 'Sin contexto nunca')
assert(!isReadOnlyCommand({ errors: 0, types: base, commands: [cd([])] }, () => false, same), 'Sin ruta va al directorio personal')

console.log('Permisos fase 1: temporizador por inactividad (actividad, retenciones, parada) y árboles de lectura verificados OK.')
