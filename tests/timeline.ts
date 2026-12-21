// E5.1.4 (phase 5): the rules of the Cronología setting. Pure: no Electron, no inference, no credentials.
import assert from 'node:assert/strict'
import type { AssistantBlock, ChatMessage } from '../src/chat-contract'
import { cleanUi } from '../electron/ui-state'
import { activityItems, type ActivityItem, type ToolBlock } from '../src/tool-activity'
import { TIMELINE_LEVELS, applyLevel, categoryOf, classicTimeline, defaultTimeline, isOpen, joinReasoning, reasoningStartsOpen, startsOpen, timelineLevel, timelineOf, withRow } from '../src/timeline'

const call = (id: string, name: string, status: ToolBlock['tool']['status'] = 'done'): ToolBlock => ({ kind: 'tool', index: 0, entry: 'e', tool: { id, name, status } })
const think = (index: number, text = 'pienso ' + index, durationMs?: number): AssistantBlock => ({ kind: 'reasoning', index, text, ...(durationMs === undefined ? {} : { durationMs }) })
const say = (index: number, text = 'texto ' + index): AssistantBlock => ({ kind: 'text', index, text })
const denied: AssistantBlock = { kind: 'denied', index: 9, tool: 'powershell', path: 'git push' }
const answer = (id: string, ...blocks: AssistantBlock[]): ChatMessage => ({ id, role: 'assistant', text: '', blocks })
const shape = (items: ActivityItem[]) => items.map(item => item.kind === 'group' ? 'g:' + item.calls.map(c => c.tool.id).join('+') : item.kind === 'call' ? 'c:' + item.call.tool.id
  : item.block.kind + (item.more ? '+' + item.more.length : ''))
const run = (timeline = defaultTimeline(), waiting?: string, tools = true) => (messages: ChatMessage[]) => activityItems(messages, waiting, timeline, tools).map(shape)
const level = (index: number) => applyLevel(defaultTimeline(), index)

// The levels, and what is called Personalizado.
assert.deepEqual(TIMELINE_LEVELS.map(entry => entry.name), ['Solo texto', 'Discreto', 'Compacto', 'Detallado', 'Todo'])
for (let i = 0; i < 5; i++) assert.equal(timelineLevel(level(i)), i, 'Cada nivel se reconoce a sí mismo: ' + i)
assert.equal(timelineLevel(withRow(level(2), 'shell', { g: false })), -1, 'Cambiar un ajuste avanzado lo deja Personalizado')
assert.equal(timelineLevel(withRow(level(2), 'comments', { v: false })), 2, 'Comentarios no cuenta para el nivel y no se puede ocultar')
assert.equal(timelineLevel(withRow(level(2), 'other', { c: true })), 2, 'Una fila sin Colapso no tiene colapso propio')
assert.equal(timelineLevel(withRow(level(0), 'shell', { g: true, c: true })), 0, 'Lo oculto no tiene agrupación ni colapso que comparar')
assert.equal(timelineLevel(defaultTimeline()), -1, 'El valor inicial (razonamiento oculto) no coincide con ningún nivel')
assert.equal(timelineLevel(withRow(defaultTimeline(), 'reasoning', { v: true })), 2, 'Con el razonamiento visible es Compacto')
const hiddenKept = applyLevel(withRow(level(2), 'shell', { g: false, c: false }), 0)
assert.deepEqual(hiddenKept.rows.shell, { v: false, g: false, c: false }, 'Ocultar conserva lo que la fila tenía')
assert.deepEqual(applyLevel(withRow(level(4), 'shell', { v: false }), 1).rows.edits, { v: true, g: true, c: true })
assert.deepEqual(withRow(defaultTimeline(), 'comments', { v: false }).rows.comments, { v: true, g: false, c: false }, 'Comentarios siempre visible y sin agrupar')

// What is stored is read for what it is.
assert.deepEqual(timelineOf(undefined), defaultTimeline())
assert.deepEqual(timelineOf('mal'), defaultTimeline())
assert.deepEqual(timelineOf({ rows: 3, fold: 'sí' }), defaultTimeline())
const stored = timelineOf({ rows: { shell: { v: false, g: false, c: false }, comments: { v: false, g: true, c: true }, other: { v: true, g: true, c: true }, reasoning: { v: 'x', g: false } }, fold: false, wrap: true, adv: false })
assert.deepEqual(stored.rows.shell, { v: false, g: false, c: false })
assert.deepEqual(stored.rows.comments, { v: true, g: false, c: false }, 'Nada guardado oculta ni agrupa los comentarios')
assert.equal(stored.rows.other.c, false, 'Las filas sin Colapso nunca arrancan abiertas por un valor guardado')
assert.deepEqual(stored.rows.reasoning, { v: false, g: false, c: true }, 'Un valor inválido toma el inicial de esa fila')
assert.deepEqual([stored.fold, stored.wrap, stored.adv], [false, true, false])
const defaults = defaultTimeline()
assert.deepEqual([defaults.rows.reasoning.v, defaults.fold, defaults.wrap], [false, true, false], 'Inicial: razonamiento oculto, mensajes plegados y código sin ajustar')
assert.deepEqual(defaults.rows.shell, { v: true, g: true, c: true }, 'Inicial: la actividad sigue agrupada y contraída como hasta ahora')

// Persistence validation (Main).
const saved = (timeline: unknown) => (cleanUi({ prefs: { timeline } }) as { prefs?: { timeline?: unknown } }).prefs?.timeline
assert.deepEqual(saved(level(3)), level(3), 'Se guarda tal cual')
assert.deepEqual(saved({ rows: { shell: { v: 'no', g: 1 } }, fold: 'x', extra: 'y', __proto__: { v: true } }), defaults, 'Lo inválido vuelve al valor inicial y lo extra se descarta')
assert.equal(saved('mal') && JSON.stringify(saved('mal')), JSON.stringify(defaults), 'Un valor que no es un objeto se guarda como el inicial')
assert.equal(Object.hasOwn((cleanUi({ prefs: {} }) as { prefs: object }).prefs, 'timeline'), false, 'Sin valor no se inventa uno')
assert.equal(JSON.stringify(timelineOf(JSON.parse(JSON.stringify(level(4))))), JSON.stringify(level(4)), 'Sobrevive a SQLite (JSON)')

// Where calls belong and how they start.
assert.deepEqual(['powershell', 'write', 'edit', 'read', 'ls', 'find'].map(categoryOf), ['shell', 'edits', 'edits', 'other', 'other', 'other'])
assert.deepEqual([level(2), level(3), level(4)].map(t => ['powershell', 'edit', 'read'].map(name => startsOpen(t, name))), [[false, false, false], [true, true, false], [true, true, false]])
assert.deepEqual([level(2), level(3), level(4)].map(reasoningStartsOpen), [false, false, true])
assert.equal(isOpen(false, true), true); assert.equal(isOpen(true, true), false, 'Cerrar lo que arranca abierto'); assert.equal(isOpen(true, false), true, 'Abrir lo que arranca cerrado'); assert.equal(isOpen(false, false), false)

// Grouping, order and visibility of the activity.
const turn = [answer('m1', think(0), say(1), call('1', 'read'), call('2', 'ls'), think(2), think(3), call('4', 'powershell'), call('5', 'powershell'), call('6', 'edit'), say(7))]
assert.deepEqual(run(level(2))(turn), [['reasoning', 'text', 'g:1+2', 'reasoning+1', 'g:4+5+6', 'text']], 'Compacto: agrupa; el razonamiento consecutivo se une')
assert.deepEqual(run(level(0))(turn), [['text', 'text']], 'Solo texto: únicamente los mensajes, en su orden')
assert.deepEqual(run(level(1))(turn), [['text', 'g:6', 'text']], 'Discreto: solo las ediciones')
assert.deepEqual(run(level(4))(turn), [['reasoning', 'text', 'g:1', 'g:2', 'reasoning', 'reasoning', 'g:4', 'g:5', 'g:6', 'text']], 'Todo: cada evento por separado, en orden')
assert.deepEqual(run()(turn), [['text', 'g:1+2', 'g:4+5+6', 'text']], 'Inicial: sin razonamiento, la actividad agrupada como hasta ahora')
assert.deepEqual(run(classicTimeline())(turn), [['reasoning', 'text', 'g:1+2', 'reasoning', 'reasoning', 'g:4+5+6', 'text']], 'Sin preferencia, lo de siempre')

// Nothing is grouped across an event, shown or not.
const across = (...between: AssistantBlock[]) => run(withRow(withRow(defaultTimeline(), 'reasoning', { v: false }), 'shell', { v: true }))([answer('m', call('1', 'powershell'), ...between, call('2', 'powershell'))])
assert.deepEqual(across(), [['g:1+2']], 'Sin nada en medio se agrupan')
assert.deepEqual(across(say(1)), [['g:1', 'text', 'g:2']], 'Un comentario las separa')
assert.deepEqual(across(think(1)), [['g:1', 'g:2']], 'Un razonamiento oculto también las separa')
const hiddenOther = run(withRow(defaultTimeline(), 'other', { v: false }))([answer('m', call('1', 'powershell'), call('x', 'read'), call('2', 'powershell'))])
assert.deepEqual(hiddenOther, [['g:1', 'g:2']], 'Una herramienta oculta entre dos visibles las separa')
assert.deepEqual(across({ index: 5, kind: 'notice', notice: 'cambio de carpeta' }), [['g:1', 'g:2']], 'Un aviso de cambio de carpeta las separa')
const reasoningAcross = (...between: AssistantBlock[]) => run(withRow(defaultTimeline(), 'reasoning', { v: true }))([answer('m', think(0), ...between, think(2))])
assert.deepEqual(reasoningAcross(), [['reasoning+1']], 'El razonamiento consecutivo se une')
assert.deepEqual(reasoningAcross(say(1)), [['reasoning', 'text', 'reasoning']], 'Un comentario separa el razonamiento')
assert.deepEqual(reasoningAcross(call('1', 'read')), [['reasoning', 'g:1', 'reasoning']], 'Una herramienta visible lo separa')
assert.deepEqual(run(withRow(withRow(defaultTimeline(), 'reasoning', { v: true }), 'other', { v: false }))([answer('m', think(0), call('1', 'read'), think(2))]), [['reasoning', 'reasoning']], 'Una herramienta oculta también')
assert.deepEqual(run(withRow(defaultTimeline(), 'reasoning', { v: true, g: false }))([answer('m', think(0), think(1))]), [['reasoning', 'reasoning']], 'Sin Grupo, cada razonamiento va aparte')
assert.deepEqual(run(withRow(defaultTimeline(), 'reasoning', { v: true }))([answer('m1', think(0)), answer('m2', think(1))]), [['reasoning+1'], []], 'Se une también entre respuestas del modelo, en el lugar del primero')
assert.deepEqual(run(withRow(defaultTimeline(), 'shell', { g: false }))([answer('m', call('1', 'powershell'), call('2', 'powershell'))]), [['g:1', 'g:2']], 'Sin Grupo, una línea por llamada')

// What is never hidden.
const critical = [answer('m', call('1', 'powershell', 'error'), call('2', 'edit', 'blocked'), call('3', 'read', 'cancelled'), call('4', 'powershell', 'denied'), call('5', 'ls', 'unknown'), call('6', 'ls', 'not-run'), denied, say(1))]
assert.deepEqual(run(level(0))(critical), [['c:1', 'c:2', 'c:3', 'c:4', 'c:5', 'c:6', 'denied', 'text']], 'En Solo texto siguen todos los errores, bloqueos, cancelaciones e interrupciones')
assert.deepEqual(run(withRow(withRow(level(4), 'shell', { v: false }), 'edits', { v: false }))(critical).flat().slice(0, 2), ['c:1', 'c:2'])
assert.deepEqual(run(level(0))([answer('m', call('1', 'powershell', 'running'))]), [[]], 'Lo que está corriendo lo muestra su indicador, no una línea oculta')
const waitingMessages = [answer('m', call('1', 'read'), call('2', 'powershell', 'running'), call('3', 'ls'))]
assert.deepEqual(run(level(2), 'e:2')(waitingMessages), [['g:1', 'g:3']], 'La llamada que espera autorización la muestra su tarjeta y ningún grupo la atraviesa')
assert.deepEqual(run(level(4), 'e:2')(waitingMessages), [['g:1', 'g:3']], 'Tampoco en Todo')
assert.deepEqual(run(level(0), 'e:2')(waitingMessages), [[]], 'Y sin ella no queda nada que mostrar con la actividad oculta')
for (let i = 0; i < 5; i++) assert.deepEqual(run(level(i))(turn).flat().filter(x => x === 'text').length, 2, 'Los comentarios y la respuesta siempre están: ' + i)

// Order is the original one, whatever is hidden.
const order = (items: ActivityItem[][]) => items.flat().flatMap(item => item.kind === 'group' ? item.calls.map(c => 'tool' + c.tool.id) : item.kind === 'call' ? ['tool' + item.call.tool.id] : [item.block.kind + item.block.index, ...(item.more ?? []).map(b => b.kind + b.index)])
const everything = order(activityItems(turn, undefined, level(4)))
assert.deepEqual(everything, ['reasoning0', 'text1', 'tool1', 'tool2', 'reasoning2', 'reasoning3', 'tool4', 'tool5', 'tool6', 'text7'], 'Todo conserva el orden de los eventos')
for (let i = 0; i < 4; i++) { const seen = order(activityItems(turn, undefined, level(i))); assert.deepEqual(seen, everything.filter(x => seen.includes(x)), 'Mismo orden en el nivel ' + i) }

// Chat has no tool calls: only the reasoning and the text.
assert.deepEqual(run(level(4), undefined, false)(turn), [['reasoning', 'text', 'reasoning', 'reasoning', 'text']], 'Chat: sin llamadas')
assert.deepEqual(run(defaultTimeline(), undefined, false)(turn), [['text', 'text']], 'Chat: el razonamiento está oculto por defecto')
assert.deepEqual(run(withRow(defaultTimeline(), 'reasoning', { v: true }), undefined, false)([answer('m', think(0), call('1', 'read'), think(2))]), [['reasoning+1']], 'Las llamadas ocultas de Chat no separan el razonamiento')

// The history is never rewritten.
const before = JSON.stringify(turn)
for (let i = 0; i < 5; i++) activityItems(turn, undefined, level(i))
assert.equal(JSON.stringify(turn), before)

// Consecutive reasoning, shown as one.
assert.deepEqual(joinReasoning([{ text: 'a', durationMs: 1000 }, { text: 'b', durationMs: 500, receiving: true }]), { text: 'a\n\nb', durationMs: 1500, receiving: true })
assert.deepEqual(joinReasoning([{ text: 'a' }, { text: 'b' }]), { text: 'a\n\nb', receiving: false }, 'Sin tiempos no se inventa uno')
console.log('timeline: ok')
