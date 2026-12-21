import assert from 'node:assert/strict'
import { clampThinkingLevel } from '@earendil-works/pi-ai/models'
import type { Model } from '@earendil-works/pi-ai'
import { PI_DEFAULT_THINKING, defaultThinking, endpointThinking, ollamaThinkingMap, piLevel } from '../electron/thinking'

// The map is the one `@ollama/pi` builds: what the model does not offer is null, `off` still sends `none`, `on` is Pi's medium.
assert.deepEqual(ollamaThinkingMap(['off', 'low', 'high', 'xhigh']), { off: 'none', minimal: null, low: 'low', medium: null, high: 'high', xhigh: 'xhigh', max: null })
assert.deepEqual(ollamaThinkingMap(['off', 'on']), { off: 'none', minimal: null, low: null, medium: 'medium', high: null, xhigh: null, max: null })
assert.equal(piLevel('on'), 'medium')
assert.equal(piLevel('max'), 'max')

// Pi records the level that was chosen, and the map says what the server receives.
const high = endpointThinking(['off', 'low', 'high', 'xhigh'], 'high')
assert.equal(high.level, 'high'); assert.equal(high.map?.high, 'high'); assert.equal(high.reasoning, true)
assert.equal(endpointThinking(['off', 'low', 'high', 'xhigh'], 'xhigh').level, 'xhigh')
const off = endpointThinking(['off', 'on'], 'off')
assert.equal(off.level, 'off'); assert.equal(off.map?.off, 'none')
const on = endpointThinking(['off', 'on'], 'on')
assert.equal(on.level, 'medium'); assert.equal(on.map?.medium, 'medium')
// No choice made: nothing is asked of the model; a value Pi has no level for is still sent as before.
assert.equal(endpointThinking(['off', 'low'], '').reasoning, false)
const legacy = endpointThinking(['off', 'weird'], 'weird')
assert.deepEqual([legacy.level, legacy.map, legacy.legacy], ['medium', { medium: 'weird' }, true])

// Default: Pi's own, moved to what the model supports.
assert.equal(PI_DEFAULT_THINKING, 'medium')
const model = (map: Record<string, string | null>) => ({ reasoning: true, thinkingLevelMap: map }) as unknown as Model<'openai-completions'>
assert.equal(defaultThinking(model({ off: 'none', low: 'low', high: 'high' , minimal: null, medium: null, xhigh: null, max: null })), clampThinkingLevel(model({ off: 'none', low: 'low', high: 'high', minimal: null, medium: null, xhigh: null, max: null }), 'medium'))
assert.equal(defaultThinking(model({ medium: 'medium', off: 'none', minimal: null, low: null, high: null, xhigh: null, max: null })), 'medium')
console.log('Niveles de razonamiento: mapa de Ollama, nivel real en Pi y predeterminado de Pi OK')

// Output limit of Ollama models (E5.1.8B): the recommendation or the ceiling; small windows keep room for the prompt; the other endpoints are as they were.
import { OLLAMA_OUTPUT_CEILING, endpointOutputLimit } from '../electron/output-limit'
assert.equal(OLLAMA_OUTPUT_CEILING, 65_536)
assert.equal(endpointOutputLimit('ollama', undefined, 131_072), 65_536)
assert.equal(endpointOutputLimit('ollama', 1_048_576, 1_048_576), 65_536)
assert.equal(endpointOutputLimit('ollama', 8_192, 131_072), 8_192)
assert.equal(endpointOutputLimit('ollama', undefined, 4_096), 4_096 - 256)
assert.equal(endpointOutputLimit('ollama', 1_000, 4_096), 1_000)
assert.equal(endpointOutputLimit('ollama', undefined, 32_768), 32_768 - 2_048)
assert.equal(endpointOutputLimit('ollama', undefined, 1), 1)
assert.equal(endpointOutputLimit('lm-studio', undefined, 131_072), 4_096)
assert.equal(endpointOutputLimit('compatible', undefined, 2_000), 1_999)
assert.equal(endpointOutputLimit('lm-studio', 9_000, 131_072), 9_000)
console.log('Límite de salida de Ollama OK')
