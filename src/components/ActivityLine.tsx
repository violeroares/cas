import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { activeElapsed, type ActivityClock } from '../activity-line'
import { formatActiveTime } from '../execution-model'
import { DOT_FRAMES } from './activity-dots'
import './activity-line.css'

const FPS = 30
/** Shown while motion is reduced: the frame where the three dots are most alike. */
const STILL = 55
/** How long the old label takes to leave and the new one to arrive. */
const LEAVE_MS = 66, ENTER_MS = 100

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

/** The label on screen: a new one waits for the old one to leave, and the width follows it. */
function Label({ text }: { text: string }) {
  const [shown, setShown] = useState(text)
  const [width, setWidth] = useState<number>()
  const slot = useRef<HTMLSpanElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  const latest = useRef(text)
  const change = useRef<{ from: number; to?: string } | null>(null)
  latest.current = text

  // The change of the prototype, frame by frame: the old label dims and rises for LEAVE_MS, the new one arrives from
  // just below in ENTER_MS, and the right edge is faded while either moves. A label that was empty only arrives.
  useEffect(() => {
    if (!change.current && text === shown) return
    if (reducedMotion().matches || document.hidden) { change.current = null; setShown(text); paint(1, 0, 0); return }
    const begin = (on: string) => ({ from: performance.now() - (on ? 0 : LEAVE_MS) })
    change.current ??= begin(shown)
    let request = 0
    const tick = () => {
      const current = change.current!, elapsed = performance.now() - current.from
      if (elapsed < LEAVE_MS) {
        const p = elapsed / LEAVE_MS
        paint(1 - .25 * p, -.6 * p, 1)
      } else {
        if (current.to === undefined) { current.to = latest.current; setShown(current.to) }
        const p = Math.min(1, (elapsed - LEAVE_MS) / ENTER_MS)
        paint(.6 + .4 * p, 1.1 * (1 - p), 1 - p)
        // A label that arrived while this one was still moving gets its own change.
        if (p === 1) {
          if (latest.current === current.to) { change.current = null; return }
          change.current = begin(current.to)
        }
      }
      request = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(request)
  }, [text])

  function paint(opacity: number, y: number, fade: number) {
    const element = label.current!
    element.style.opacity = String(opacity)
    element.style.transform = `translateY(${y}px)`
    const mask = fade > 0 ? `linear-gradient(90deg,#000 calc(100% - ${14 * fade}px),transparent)` : 'none'
    slot.current!.style.maskImage = mask
    slot.current!.style.webkitMaskImage = mask
  }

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
export function ActivityLine({ label, phase, clock, open, toggle }: { label: string; phase: string; clock: ActivityClock; open?: boolean; toggle?: () => void }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const refresh = () => setNow(performance.now())
    refresh()
    const timer = window.setInterval(refresh, 250)
    return () => window.clearInterval(timer)
  }, [])
  const elapsed = activeElapsed(clock, now)
  // Claude Desktop shows the first label alone: the time appears at about two seconds.
  const timed = elapsed >= 2000
  // As the header of a tool it is the button that opens its card, and its chevron says whether it is open.
  const content = <>
    <Dots />
    <Label text={label} />
    {timed && <time className="act-time" dateTime={'PT' + Math.floor(elapsed / 1000) + 'S'}>{formatActiveTime(elapsed)}</time>}
    {(toggle ? !!label : timed && label) && <span className="act-chevron" aria-hidden />}
  </>
  const common = { className: 'act-line', 'data-phase': phase, 'data-paused': clock.pausedAt !== undefined, 'data-open': toggle ? !!open : undefined }
  return toggle ? <button {...common} type="button" aria-expanded={!!open} onClick={toggle}>{content}</button> : <div {...common}>{content}</div>
}
