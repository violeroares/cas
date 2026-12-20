import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { activeElapsed, type ActivityClock } from '../activity-line'
import { formatActiveTime } from '../execution-model'
import { DOT_FRAMES } from './activity-dots'
import { deadline, frame, retarget, settle, startMotion, type LabelMotion, type LabelView } from '../label-motion'
import './activity-line.css'

const FPS = 30
/** Shown while motion is reduced: the frame where the three dots are most alike. */
const STILL = 55
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)')

function Dots() {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current!, context = element.getContext('2d')
    if (!context) return
    const size = Math.round(16 * (window.devicePixelRatio || 1)), scale = size / 28
    element.width = element.height = size
    const motion = reducedMotion(), from = performance.now()
    let request = 0, drawn = -1
    const paint = (frame: number) => {
      if (frame === drawn) return
      drawn = frame
      context.clearRect(0, 0, size, size)
      context.fillStyle = '#ce6f59'
      for (const [x, y, diameter] of DOT_FRAMES[frame]!) {
        context.beginPath()
        context.arc(size / 2 + x * scale, size / 2 + y * scale, diameter / 2 * scale, 0, Math.PI * 2)
        context.fill()
      }
    }
    const tick = () => {
      paint(Math.floor(Math.max(0, performance.now() - from) / 1000 * FPS) % DOT_FRAMES.length)
      request = requestAnimationFrame(tick)
    }
    const start = () => {
      cancelAnimationFrame(request)
      if (motion.matches) paint(STILL)
      else tick()
    }
    start()
    motion.addEventListener('change', start)
    return () => { cancelAnimationFrame(request); motion.removeEventListener('change', start) }
  }, [])
  return <canvas ref={canvas} className="act-dots" aria-hidden />
}

/** The label on screen: one transition toward the label of the current state, as drawn by `label-motion`. */
function Label({ text }: { text: string }) {
  const [shown, setShown] = useState(text)
  const [width, setWidth] = useState<number>()
  const slot = useRef<HTMLSpanElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  const motion = useRef(startMotion(text))
  const loop = useRef({ request: 0, backup: 0 })

  function paint({ opacity, y, fade }: LabelView) {
    const element = label.current, wrapper = slot.current
    if (!element || !wrapper) return
    element.style.opacity = String(opacity)
    element.style.transform = `translateY(${y}px)`
    const mask = fade > 0 ? `linear-gradient(90deg,#000 calc(100% - ${14 * fade}px),transparent)` : 'none'
    wrapper.style.maskImage = mask
    wrapper.style.webkitMaskImage = mask
  }
  const stop = () => { cancelAnimationFrame(loop.current.request); window.clearTimeout(loop.current.backup); loop.current.request = 0 }
  const apply = (next: LabelMotion) => { motion.current = next; setShown(current => current === next.shown ? current : next.shown) }

  useEffect(() => {
    const now = performance.now()
    // Without motion (reduced, or a window that is not shown) the label simply is the current one.
    if (reducedMotion().matches || document.hidden) { stop(); apply(settle(retarget(motion.current, text, now))); paint({ opacity: 1, y: 0, fade: 0 }); return }
    apply(retarget(motion.current, text, now))
    const tick = () => {
      const step = frame(motion.current, performance.now())
      apply(step.m)
      paint(step.view)
      loop.current.request = step.m.phase === 'idle' ? 0 : requestAnimationFrame(tick)
      if (step.m.phase === 'idle') window.clearTimeout(loop.current.backup)
    }
    cancelAnimationFrame(loop.current.request)
    tick()
    // Where no frame is delivered (a window that is covered) the transition still ends, armed again at every change.
    window.clearTimeout(loop.current.backup)
    if (motion.current.phase !== 'idle') loop.current.backup = window.setTimeout(() => { cancelAnimationFrame(loop.current.request); apply(settle(motion.current)); paint({ opacity: 1, y: 0, fade: 0 }) }, deadline(motion.current, performance.now()) + 80)
  }, [text])
  useEffect(() => stop, [])

  useLayoutEffect(() => {
    const element = label.current!
    const measure = () => { setWidth(element.offsetWidth); element.style.setProperty('--act-w', element.offsetWidth + 'px') }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [shown])
  return <span className="act-slot" ref={slot} style={{ width }}>
    <span className="act-label" role="status" ref={label}>{shown}</span>
  </span>
}

/** E5.1.4: the dots, what the run is doing and for how long. Code only; it goes away when the run ends well. */
export function ActivityLine({ label, phase, clock, open, toggle, after = 2000, chevron = true }: {
  label: string; phase: string; clock: ActivityClock; open?: boolean; toggle?: () => void
  /** Milliseconds of run before the clock shows, and whether the line shows its decorative chevron. */
  after?: number; chevron?: boolean
}) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const refresh = () => setNow(performance.now())
    refresh()
    const timer = window.setInterval(refresh, 250)
    return () => window.clearInterval(timer)
  }, [])
  const elapsed = activeElapsed(clock, now)
  // Claude Desktop shows the first label alone: the time appears at about two seconds.
  const timed = elapsed >= after
  // As the header of a tool it is the button that opens its card, and its chevron says whether it is open.
  const content = <>
    <Dots />
    <Label text={label} />
    {timed && <time className="act-time" dateTime={'PT' + Math.floor(elapsed / 1000) + 'S'}>{formatActiveTime(elapsed)}</time>}
    {(toggle ? !!label : chevron && timed && label) && <span className="act-chevron" aria-hidden />}
  </>
  const common = { className: 'act-line', 'data-phase': phase, 'data-paused': clock.pausedAt !== undefined, 'data-open': toggle ? !!open : undefined }
  return toggle ? <button {...common} type="button" aria-expanded={!!open} onClick={toggle}>{content}</button> : <div {...common}>{content}</div>
}
