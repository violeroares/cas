import { clampThinkingLevel, getSupportedThinkingLevels } from '@earendil-works/pi-ai/models'
import type { Model, ModelThinkingLevel } from '@earendil-works/pi-ai'

/** Pi's own default level (core/defaults.js, not exported by the package; tests/thinking.ts checks that it still is this one). */
export const PI_DEFAULT_THINKING: ModelThinkingLevel = 'medium'

const LEVELS: readonly ModelThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
type ThinkingMap = NonNullable<Model<'openai-completions'>['thinkingLevelMap']>
const known = (value: string): value is ModelThinkingLevel => (LEVELS as readonly string[]).includes(value)

/**
 * The `thinkingLevelMap` Pi needs for an Ollama model, built as `@ollama/pi` builds it from `/api/show`: a level the model does not offer is
 * `null`; `on` (a model that only switches thinking on and off) is Pi's `medium`; `off` keeps sending `none`, which is what CAS has always sent.
 * `levels` are the values CAS keeps from `thinking.values` (`false` is `off`, `true` is `on`).
 */
export function ollamaThinkingMap(levels: readonly string[]): ThinkingMap {
  const map = Object.fromEntries(LEVELS.map(level => [level, null])) as ThinkingMap
  for (const level of levels) {
    if (level === 'off') map.off = 'none'
    else if (level === 'on') map.medium = 'medium'
    else if (known(level)) map[level] = level
  }
  return map
}

/** The label of the selector as a Pi level. */
export const piLevel = (effort: string): ModelThinkingLevel => effort === 'on' ? 'medium' : known(effort) ? effort : 'medium'

/**
 * What a run of an Ollama model asks Pi for. Pi records `level` and sends `map[level]` as `reasoning_effort`. A value Pi cannot express as a
 * level (`legacy`) is still sent as it always was: as the `medium` level of a one-value map.
 */
export function endpointThinking(levels: readonly string[], effort: string) {
  if (!effort) return { reasoning: false, level: 'off' as ModelThinkingLevel, map: undefined, legacy: false }
  if (effort !== 'on' && !known(effort)) return { reasoning: true, level: 'medium' as ModelThinkingLevel, map: { medium: effort } as ThinkingMap, legacy: true }
  const map = ollamaThinkingMap(levels.includes(effort) ? levels : [...levels, effort])
  const probe = { reasoning: true, thinkingLevelMap: map } as Model<'openai-completions'>
  return { reasoning: true, level: clampThinkingLevel(probe, piLevel(effort)), map, legacy: false }
}

/** Pi's default level for this model, moved to one it supports. */
export const defaultThinking = (model: Model<any>) => clampThinkingLevel(model, PI_DEFAULT_THINKING)
export { getSupportedThinkingLevels }
