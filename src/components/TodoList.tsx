import { memo, useLayoutEffect, useRef } from 'react'
import type { TodoState, TodoStatus } from '../todo'
import './todo-list.css'

const labels: Record<TodoStatus, string> = { pending: 'Pendiente', in_progress: 'En curso', completed: 'Completada' }

export interface TodoAppearance { born?: number; items: Map<number, number> }

export const TodoList = memo(function TodoList({ state, active, reduced, appearance }: { state: TodoState; active: boolean; reduced: boolean; appearance: TodoAppearance }) {
  const card = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = card.current
    if (!element) return
    const now = Number(document.timeline.currentTime ?? performance.now())
    const first = appearance.born === undefined
    appearance.born ??= now
    const animation = element.getAnimations()[0]
    if (animation) animation.startTime = appearance.born
    element.querySelectorAll<HTMLElement>('.tdl-i').forEach((row, index) => {
      const id = state.items[index]!.id
      const born = appearance.items.get(id) ?? now + (first ? [0, 140, 270, 470, 600][Math.min(index, 4)]! : 0)
      appearance.items.set(id, born)
      const fade = row.getAnimations()[0]
      if (fade) fade.startTime = born
    })
    for (const ring of element.querySelectorAll('.tdl-ring:not(.still)')) {
      const animation = ring.getAnimations()[0]
      if (animation) animation.startTime = 0
    }
  }, [state.revision, active, reduced, appearance])
  return <div ref={card} className={'tdl tdl-new' + (reduced || !active ? ' tdl-reduced' : '')}>
    <p className="tdl-t">{state.title}</p>
    <ul className="tdl-l">{state.items.map(item => <li key={item.id} className="tdl-i tdl-new" data-s={item.status}>
      <span className="tdl-ic" role="img" aria-label={labels[item.status]}>
        {item.status === 'in_progress' ? <span className={'tdl-ring' + (!active || reduced ? ' still' : '')} /> :
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            {item.status === 'pending' ? <circle cx="7" cy="7" r="6.25" stroke="currentColor" strokeWidth="1.2" strokeDasharray="3 1.91" strokeDashoffset="1.5" /> :
              <><circle cx="7" cy="7" r="7" fill="currentColor" /><path d="M3.7 7.2 6.1 9.6 10.4 4.6" stroke="var(--main)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></>}
          </svg>}
      </span><span>{item.text}</span>
    </li>)}</ul>
  </div>
}, (a, b) => a.appearance === b.appearance && a.active === b.active && a.reduced === b.reduced && JSON.stringify(a.state) === JSON.stringify(b.state))
