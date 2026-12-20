import assert from 'node:assert/strict'
import { activeElapsed, activityLabel, hostsActivity, pauseClock } from '../src/activity-line'
import { activityItems, groupSegments, type ActivityItem, type ToolBlock } from '../src/tool-activity'
import type { AssistantBlock, ChatMessage } from '../src/chat-contract'
import { contentRows, diffRows, newContent, toolChange } from '../src/file-change'
import { markRows } from '../src/word-diff'
import { diffSides, exposesSecret, holdsSecret, patchSides, textSides } from '../electron/secret-view'

// Wording and grouping.
const call = (id: string, name: string, extra: Partial<ToolBlock['tool']> = {}): ToolBlock => ({ kind: 'tool', index: 0, entry: 'e', tool: { id, name, status: 'done', ...extra } })
const line = (...tools: ToolBlock[]) => groupSegments(tools.map(block => block.tool)).map(part => part.text).join(' ')
assert.equal(line(call('1', 'write', { target: 'a/p.txt', created: true }), call('2', 'read', { target: 'a/p.txt' })), 'Creó y leyó p.txt')
assert.equal(line(call('1', 'write', { target: 'a/p.txt', created: true, added: 1 })), 'Creado p.txt +1')
assert.equal(line(call('1', 'edit', { target: 'p.txt', added: 2, removed: 1 })), 'Editó p.txt +2 −1')
assert.equal(line(call('1', 'write', { target: 'p.txt', created: false, added: 1, removed: 0 })), 'Editó p.txt +1 −0')
assert.equal(line(call('1', 'edit', { target: 'p.txt', added: 2, removed: 1, status: 'error' })), 'Editando p.txt', 'Lo que no se aplicó no cuenta líneas')

// E5.1.4: the activity line of Code only says what the run is really doing.
const running = (name: string, extra: Partial<ToolBlock['tool']> = {}) => call('r', name, { status: 'running', ...extra }).tool
assert.deepEqual((['preparing', 'initializing', 'connecting', 'waiting', 'reasoning', 'responding', 'tools'] as const).map(phase => activityLabel(phase, [], false)),
  ['Preparando worktree', 'Inicializando', 'Conectando', 'Esperando resultados', 'Pensando', '', 'Ejecutando herramientas'])
assert.equal(activityLabel('tools', [running('powershell', { description: 'Run the tests' })], false), 'Run the tests')
assert.equal(activityLabel('tools', [running('powershell', { target: 'Get-Date' })], false), 'Ejecutando un comando', 'Nunca se interpreta la orden')
assert.equal(activityLabel('tools', [running('read', { target: 'src/main.tsx' })], false), 'Leyendo src/main.tsx')
assert.equal(activityLabel('tools', [running('read'), running('powershell')], false), 'Ejecutando herramientas')
assert.equal(activityLabel('authorization', [running('powershell', { description: 'Borrar' })], false), 'Esperando autorización')
assert.equal(activityLabel('tools', [running('powershell')], true), 'Esperando autorización', 'Con una tarjeta en pantalla, la orden todavía no corre')

// The indicator lives in the header of the tool in progress; on its own only when there is none to open.
assert.equal(hostsActivity([]), false)
assert.equal(hostsActivity([running('powershell')]), true)
assert.equal(hostsActivity([running('read'), running('powershell')]), true)

// The clock of the line stops while the user is being asked; nothing else changes.
let clock: { startedAt: number; paused?: number; pausedAt?: number } = { startedAt: 1000 }
assert.equal(activeElapsed(clock, 3000), 2000)
assert.equal(pauseClock(clock, false, 3000), clock, 'Sin espera no hay nada que anotar')
clock = pauseClock(clock, true, 3000)
assert.equal(pauseClock(clock, true, 8000), clock, 'Otra tarjeta durante la misma espera no reinicia la pausa')
assert.equal(activeElapsed(clock, 60_000), 2000)
clock = pauseClock(clock, false, 10_000)
assert.equal(activeElapsed(clock, 11_000), 3000)
clock = pauseClock(pauseClock(clock, true, 11_000), false, 15_000)
assert.equal(activeElapsed(clock, 16_000), 4000, 'Las esperas se suman')

// What one operation did, from the arguments and result details alone.
assert.equal(newContent('write', { path: 'a', content: 'x\ny\n' }), 'x\ny\n')
assert.equal(newContent('edit', { edits: [{ oldText: 'a', newText: 'uno' }, { oldText: 'b', newText: 'dos' }] }), 'uno\ndos')
assert.equal(newContent('edit', { edits: JSON.stringify([{ oldText: 'a', newText: 'uno' }]) }), 'uno')
assert.equal(newContent('edit', { oldText: 'a', newText: 'solo' }), 'solo')
assert.deepEqual(toolChange('write', { content: 'a\nb\n' }, { created: true }), { added: 2 })
assert.deepEqual(toolChange('write', { content: 'a' }, { created: false }), {}, 'Una sobrescritura sin diff guardado no inventa contadores')
assert.deepEqual(toolChange('write', { content: 'a' }, undefined), {})
assert.deepEqual(toolChange('edit', {}, { diff: ' 1 igual\n-2 antes\n+2 ahora\n+3 más\n    ...' }), { added: 2, removed: 1 })
assert.equal(contentRows('x'.repeat(600)).truncated, true)
const changed = markRows(diffRows('-1 Validación final de autorización manual\n+1 Validación de edición de archivo\n+2 Segunda línea').rows)
assert.deepEqual(changed.map(row => row.parts?.filter(part => part.mark).map(part => part.text)), [['final', 'autorización manual'], ['edición de archivo'], undefined])
assert.equal(changed[1]!.parts!.map(part => part.text).join(''), changed[1]!.text)
assert.equal(line(call('1', 'edit', { target: 'a.ts' }), call('2', 'edit', { target: 'b.ts' }), call('3', 'write', { target: 'c.ts', created: true }), call('4', 'powershell'), call('5', 'powershell')),
  'Editó 2 archivos, creó c.ts, ejecutó 2 comandos')
assert.equal(line(call('1', 'find'), call('2', 'ls')), 'Buscó archivos, listó archivos')
assert.equal(line(call('1', 'write', { target: 'viejo.txt' })), 'Escribió viejo.txt')
assert.equal(line(call('1', 'read', { target: 'x' }), call('2', 'powershell', { status: 'running' })), 'Ejecutando un comando')
const answer = (id: string, ...blocks: AssistantBlock[]): ChatMessage => ({ id, role: 'assistant', text: '', blocks })
const failed = call('3', 'read', { target: 'roto', status: 'error' })
const items = activityItems([answer('m1', { kind: 'text', index: 0, text: 'voy' }, call('1', 'read')), answer('m2', call('2', 'read'), failed),
  answer('m3', call('4', 'ls'), { kind: 'reasoning', index: 1, text: 'pienso' }, call('5', 'ls'))])
const shape = (list: ActivityItem[]) => list.map(item => item.kind === 'group' ? 'grupo:' + item.calls.map(block => block.tool.id).join('+') : item.kind === 'call' ? 'sola:' + item.call.tool.id : item.block.kind)
assert.deepEqual(items.map(shape), [['text', 'grupo:1+2'], ['sola:3'], ['grupo:4', 'reasoning', 'grupo:5']], 'Cada llamada aparece una sola vez')
// The call waiting for authorization is left to its card, whatever the tool; the rest of its group stays.
for (const name of ['write', 'edit', 'powershell']) {
  const messages = [answer('m1', call('1', 'read'), call('2', name, { status: 'running' }), call('3', 'ls'))]
  const before = JSON.stringify(messages)
  const waiting = messages[0]!.blocks![1] as ToolBlock
  assert.deepEqual(activityItems(messages, waiting.entry + ':' + waiting.tool.id).map(shape), [['grupo:1+3']], name)
  assert.deepEqual(activityItems(messages).map(shape), [['grupo:1+2+3']], 'Resuelta la autorización, vuelve con su estado')
  assert.equal(JSON.stringify(messages), before, 'El historial no cambia')
}
// A credential of several lines is recognized however a diff or a change splits it. All of these are made up.
const long = ['-----BEGIN FICTICIA-----', 'lineaUNOficticia0001', 'lineaDOSficticia0002', '-----END FICTICIA-----']
const short = ['{', 'k1x', 'q9', 'z7w', '}']
for (const lines of [long, short]) for (const secret of [lines.join('\n'), lines.join('\r\n')]) {
  const shows = (diff: string) => exposesSecret(diffSides(diff), [secret])
  assert(exposesSecret(textSides(lines.join('\r\n')), [secret]) && exposesSecret(textSides('x = 1\n' + lines.join('\n')), [secret]))
  assert(shows(lines.map((text, i) => '+' + (i + 1) + ' ' + text).join('\n')), 'Creada')
  assert(shows([' 1 ' + lines[0], ' 2 ' + lines[1], '-3 ' + lines[2], '+3 cambiada', ' 4 ' + lines[3]].join('\n')), 'Una línea modificada')
  assert(shows([' 3 ' + lines.at(-2), ' 4 ' + lines.at(-1), '+5 nueva'].join('\n')), 'Contexto de un cambio vecino')
}
assert(exposesSecret(diffSides('-2 lineaUNOficticia0001\n+2 lineaUNOficticia9999'), [long.join('\n')]), 'Parcial: la línea original')
assert(exposesSecret(textSides('clave = "lineaDOSficticia0002"'), [long.join('\n')]), 'Una línea dentro de otra')
assert(exposesSecret(patchSides('--- f\n+++ f\n@@ -1,2 +1,2 @@\n k1x\n-q9\n+q8'), [short.join('\n')]))
assert(!exposesSecret(diffSides(' 1 {\n 2 }\n-3 const a = 1\n+3 const a = 2\n   ...\n 9 }'), [short.join('\n'), long.join('\n')]), 'Un cambio corriente se muestra')
assert(!exposesSecret(textSides('k1x\notra cosa\nq9'), [short.join('\n')]), 'Líneas sueltas y separadas no bastan')
assert(!exposesSecret(textSides('una-sola-linea'), ['una-sola-linea']), 'Las de una línea se redactan como antes')
assert(holdsSecret(textSides('clave = una-sola-linea;'), ['una-sola-linea']) && holdsSecret(diffSides('-1 una-sola-linea\n+1 otra'), ['una-sola-linea']), 'Al ejecutar, también las de una línea')
assert(holdsSecret(textSides(long.join('\n')), [long.join('\n')]) && !holdsSecret(textSides('nada que ver'), ['una-sola-linea', long.join('\n'), '']))
// A line of a diff may hold a lone CR or U+2028: it is read all the same, and "..." still separates.
for (const end of ['\r', '\u2028']) {
  assert(exposesSecret(diffSides('-1 antes' + end + 'lineaUNOficticia0001' + end + 'x'), [long.join('\n')]), 'No se descarta la línea')
  assert(holdsSecret(diffSides('-1 antes' + end + 'una-sola-linea'), ['una-sola-linea']))
}
assert(exposesSecret(diffSides('-1 k1x\rq9'), [short.join('\n')]) && !exposesSecret(diffSides(' 1 k1x\n   ...\n 9 q9'), [short.join('\n')]))
assert.deepEqual(toolChange('edit', {}, { omitted: true, added: 2, removed: 1 }), { added: 2, removed: 1 })

console.log('E5.1.3 B: textos, grupos y cada llamada una sola vez OK')
