/**
 * Detects a run that has really stalled, instead of capping how long a run may last.
 *
 * The timer measures silence while the agent is waiting on the model provider: every event of the session (streamed text, reasoning, messages,
 * tool progress) re-arms it. It does not run while something else legitimately holds the run: a tool executing (a long build keeps its own
 * limit), a pending authorization, or preparation work. Manual cancellation is independent of this.
 */
export function idleWatchdog(ms: number, onIdle: () => void) {
  const holds = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const clear = () => { if (timer) { clearTimeout(timer); timer = undefined } }
  const arm = () => {
    clear()
    if (stopped || holds.size) return
    timer = setTimeout(() => { timer = undefined; if (!stopped && !holds.size) onIdle() }, ms)
  }
  arm()
  return {
    /** Activity was observed: restart the silence period (no effect while something holds the run). */
    touch: arm,
    /** The run is held by `key` (tool, authorization, preparation): the silence period is suspended. */
    hold(key: string) { holds.add(key); clear() },
    /** `key` finished: the silence period restarts from now. */
    release(key: string) { if (holds.delete(key)) arm() },
    stop() { stopped = true; clear() },
  }
}
