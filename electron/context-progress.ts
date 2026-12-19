/**
 * E5.1.8A. The figure while a run is working. At every boundary it is Pi's own (`getContextUsage`, read after Pi saved
 * the message); while an answer is being generated, the partial one is added with Pi's estimator to the last of those
 * readings, at most once a second. Nothing is written to the session and nothing is scheduled with timers.
 */
import { estimateTokens } from '@earendil-works/pi-coding-agent'
import type { ContextSnapshot } from '../src/context-usage'

const INTERVAL_MS = 1_000
/** What the panel can tell apart: an event that would not move any figure is not sent. */
const visible = ({ tokens, estimated, parts }: ContextSnapshot) =>
  JSON.stringify([estimated, tokens === undefined ? null : Math.round(tokens / 100), parts && Object.values(parts).map(part => Math.round(part / 100))])

export function contextProgress(read: () => ContextSnapshot, publish: (context: ContextSnapshot) => void, running: () => boolean, now = () => performance.now()) {
  /** The last reading from Pi; none while a message has ended and is not saved yet, so it is never counted twice. */
  let base: ContextSnapshot | undefined
  let sent = '', sentAt = -Infinity, closed = false
  const send = (context: ContextSnapshot) => {
    const key = visible(context)
    if (key === sent) return
    sent = key
    sentAt = now()
    publish(context)
  }
  const settle = () => {
    if (closed || !running()) return
    base = read()
    send(base)
  }
  return {
    /** Everything in the context is saved: read it from Pi. */
    settle,
    /** Pi announces a message just before saving it: read right after. */
    appended() {
      base = undefined
      queueMicrotask(settle)
    },
    /** The answer being generated: reasoning, text and tool arguments so far. */
    partial(message: Parameters<typeof estimateTokens>[0]) {
      if (closed || !running() || base?.tokens === undefined || now() - sentAt < INTERVAL_MS) return
      const added = estimateTokens(message)
      if (!added) return
      send({ ...base, tokens: base.tokens + added, estimated: true, ...(base.parts ? { parts: { ...base.parts, messages: base.parts.messages + added } } : {}) })
    },
    close() { closed = true },
  }
}
