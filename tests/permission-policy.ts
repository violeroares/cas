import assert from 'node:assert/strict'
import type { OperationClass } from '../electron/operation-classifier'
import { decidePowerShell, PLAN_BLOCK_REASON, RESERVED_BLOCK_REASON, type Decision, type PermissionMode } from '../electron/permission-policy'

// Permisos 2.2: the approved matrix, exactly. Pure function: the same input always gives the same answer, and nothing a user answered before can change it.
const classes: OperationClass[] = ['R', 'E', 'B', 'G1', 'T', 'I', 'G2', 'X', 'O', 'U', 'P']
const matrix: Record<PermissionMode, Decision[]> = {
  //                  R        E        B        G1       T        I        G2       X        O        U        P
  'Manual':           ['allow', 'ask',   'ask',   'ask',   'ask',   'ask',   'ask',   'ask',   'ask',   'ask',   'block'],
  'Aceptar ediciones': ['allow', 'allow', 'allow', 'ask',   'ask',   'ask',   'ask',   'ask',   'ask',   'ask',   'block'],
  'Automático':       ['allow', 'allow', 'allow', 'allow', 'ask',   'ask',   'ask',   'ask',   'ask',   'ask',   'block'],
  'Plan':             ['allow', 'block', 'block', 'block', 'block', 'block', 'block', 'block', 'block', 'block', 'block'],
}
for (const [mode, row] of Object.entries(matrix) as Array<[PermissionMode, Decision[]]>) {
  classes.forEach((operation, index) => {
    const result = decidePowerShell(mode, operation)
    assert.equal(result.decision, row[index], `${mode} / ${operation}`)
    assert.deepEqual(decidePowerShell(mode, operation), result, 'Sin estado: la misma entrada da la misma salida')
  })
}
// Reserved data is a hard block everywhere, with its own reason; nothing but R is allowed in Plan.
for (const mode of Object.keys(matrix) as PermissionMode[]) assert.equal(decidePowerShell(mode, 'P').reason, RESERVED_BLOCK_REASON)
assert.equal(decidePowerShell('Plan', 'E').reason, PLAN_BLOCK_REASON)
// Test and build runners (T) and unknown commands (U) never run unattended in any mode: no transitional exception.
for (const mode of ['Aceptar ediciones', 'Automático'] as const) for (const operation of ['T', 'U', 'I', 'X', 'O', 'G2'] as const) assert.equal(decidePowerShell(mode, operation).decision, 'ask')
// Local Git is unattended in Automático only; the other modes keep asking.
assert.equal(decidePowerShell('Automático', 'G1').decision, 'allow'); for (const mode of ['Manual', 'Aceptar ediciones'] as const) assert.equal(decidePowerShell(mode, 'G1').decision, 'ask')
// A verified routine test or build runs unattended in Automático only.
assert.equal(decidePowerShell('Automático', 'T', { verified: true }).decision, 'allow')
assert.equal(decidePowerShell('Manual', 'T', { verified: true }).decision, 'ask'); assert.equal(decidePowerShell('Aceptar ediciones', 'T', { verified: true }).decision, 'ask'); assert.equal(decidePowerShell('Plan', 'T', { verified: true }).decision, 'block')
for (const operation of ['I', 'G2', 'X', 'O', 'U'] as const) assert.equal(decidePowerShell('Automático', operation, { verified: true }).decision, 'ask', operation)
console.log('Permisos 2.2: matriz de decisiones (4 modos × 11 clases), P no autorizable, sin excepciones para pruebas y compilaciones OK.')
