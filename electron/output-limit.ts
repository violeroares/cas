/** The operating ceiling CAS gives an Ollama model that says nothing about how much it can write (the one `@ollama/pi` uses). It is not a capacity of the model. */
export const OLLAMA_OUTPUT_CEILING = 65_536
/** Up to this window Ollama's extension leaves room for the prompt inside the window. */
const SMALL_CONTEXT = 32_768

/**
 * The `maxTokens` Pi is given for a model of an endpoint. Ollama follows `@ollama/pi`: the output limit Ollama recommends for the model (kept in
 * `entry.output`) or else the ceiling, never more than the ceiling, and inside a small window never more than what is left once a sixteenth of it
 * is kept for the prompt. Pi still reduces it on every request to what the window has free. The other endpoints keep their own limit.
 */
export function endpointOutputLimit(kind: string | undefined, output: number | undefined, contextWindow: number) {
  if (kind !== 'ollama') return output ?? Math.min(4_096, Math.max(1, contextWindow - 1))
  const limit = Math.min(output ?? OLLAMA_OUTPUT_CEILING, OLLAMA_OUTPUT_CEILING)
  return contextWindow <= SMALL_CONTEXT ? Math.max(1, Math.min(limit, contextWindow - Math.ceil(contextWindow / 16))) : limit
}
