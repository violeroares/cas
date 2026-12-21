import { useMemo, useState } from 'react'
import { isOpen, timelineOf, type TimelinePrefs } from '../timeline'
import { useS } from '../store'

/** E5.1.4: the Cronología setting, read for what it is (a missing or damaged value is the default). */
export function useTimeline(): TimelinePrefs {
  const stored = useS(s => s.prefs.timeline)
  return useMemo(() => timelineOf(stored), [stored])
}

/** What the user toggled, so that the same line stays as they left it when its record takes another form or the view is drawn again. */
const toggled = new Set<string>()

/**
 * A line is open as it starts (`startsOpen`, set by the Cronología setting, so a change applies to what is already on
 * screen) unless the user toggled it. A line without a key remembers it only while it is on screen.
 */
export function useOpen(key: string | undefined, startsOpen = false): [boolean, () => void] {
  const [local, setLocal] = useState(false)
  const [, redraw] = useState(0)
  const open = isOpen(key ? toggled.has(key) : local, startsOpen)
  return [open, () => {
    if (!key) { setLocal(!local); return }
    if (toggled.has(key)) toggled.delete(key); else toggled.add(key)
    redraw(count => count + 1)
  }]
}
