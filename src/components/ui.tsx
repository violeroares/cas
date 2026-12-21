import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../icons'
import { closeMenu, closeModal, useS } from '../store'
import type { MenuAction, MenuItem } from '../types'

export const Toggle = ({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) => <button role="switch" aria-label={label} disabled={disabled} aria-checked={on} className={'tg' + (on ? ' on' : '')} onClick={() => onChange(!on)} />
export const IB = ({ icon, tip, kbd, on, onClick, disabled, s = 16, ring, tipr, tipl, onMouseEnter, onMouseLeave }: { icon: string; tip?: string; kbd?: string; on?: boolean; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; s?: number; ring?: boolean; tipr?: boolean; tipl?: boolean; onMouseEnter?: () => void; onMouseLeave?: () => void }) =>
  <button className={'ib' + (on ? ' on' : '') + (ring ? ' ring' : '')} data-tip={tip} data-kbd={kbd} data-tipr={tipr ? '' : undefined} data-tipl={tipl ? '' : undefined} aria-label={tip} onClick={onClick} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} disabled={disabled}><Icon n={icon} s={s} /></button>

function Expand({ it, depth, onSub }: { it: MenuItem; depth: number; onSub: (el: HTMLElement | null, it: MenuItem | null) => void }) {
  const [open, setOpen] = useState(false)
  return open ? <Items items={it.expand!} depth={depth} onSub={onSub} /> : <button className="mi" style={{ color: 'var(--muted)' }} onClick={() => setOpen(true)}>{it.icon && <Icon n={it.icon} s={16} />}<span className="txt">{it.label}</span></button>
}
function Items({ items, depth, onSub }: { items: MenuItem[]; depth: number; onSub: (el: HTMLElement | null, it: MenuItem | null) => void }) {
  const [q, setQ] = useState('')
  const search = items.find(it => it.search)
  const visible = q && search?.searchItems ? [search, ...search.searchItems] : items
  return <>{visible.filter(it => !it.find || !q || (it.label ?? '').toLowerCase().includes(q.toLowerCase())).map((it, i) => {
    if (it.sep) return <div key={i} className="msep" />
    if (it.expand) return <Expand key={i} it={it} depth={depth} onSub={onSub} />
    if (it.header) return <div key={i} className="mhd">{it.header}</div>
    if (it.search) return <label key="search" className="msearch"><Icon n="search" s={15} /><input ref={el => { if (el && !el.dataset.f) { el.dataset.f = "1"; setTimeout(() => el.focus(), 40) } }} aria-label={it.label ?? 'Buscar'} placeholder={it.label ?? 'Buscar'} value={q} onChange={e => setQ(e.target.value)} /></label>
    if (it.note) return <div key={i} className="mnote">{it.note}</div>
    const button = <button key={i} className={'mi' + (it.sub ? ' two' : '') + (it.danger ? ' danger' : '') + (it.actions ? ' has-acts' : '')} disabled={it.disabled}
      title={it.title}
      aria-haspopup={it.items ? true : undefined}
      onKeyDown={event => {
        if (it.items && event.key === 'ArrowRight') {
          event.preventDefault()
          event.currentTarget.click()
        }
      }}
      onMouseEnter={e => { onSub(it.items ? e.currentTarget : null, it.items ? it : null); if (it.tip) showMenuTip(it.tip, e.currentTarget); else hideMenuTip() }}
      onMouseLeave={() => { if (it.tip) hideMenuTip() }}
      onClick={event => { if (it.items) {
        onSub(event.currentTarget, it)
        if (event.detail === 0) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.msub .mi:not(:disabled)')?.focus())
        return
      } if (it.toggle !== undefined) { it.onToggle?.(!it.toggle); return } if (!it.keep) closeMenu(); it.onClick?.() }}>
      {it.box !== undefined && <span className={'cbx' + (it.box ? ' on' : '')}>{it.box && <Icon n="check" s={13} />}</span>}
      {it.icon && <Icon n={it.icon} s={16} />}
      <span className="txt">{it.label}{it.pill && <span className="pill2"><Icon n="info" s={11} />{it.pill.text}</span>}{it.sub && <small>{it.sub}</small>}</span>
      {it.tag && <span className="pill2" style={{ marginLeft: 0 }}>{it.tag}</span>}{it.info && <Icon n="info" s={14} style={{ color: 'var(--muted)' }} />}
      {it.pill?.link && <span className="plink">{it.pill.link}</span>}
      {it.button && <span className="mbtn">{it.button}</span>}
      {(it.trail || it.kbd) && <span className="tr">{it.trail ?? it.kbd}</span>}
      {it.checked && <Icon n="check" s={16} className="chk" style={{ color: 'var(--toggle)' }} />}
      {it.toggle !== undefined && <span className={'tg' + (it.toggle ? ' on' : '')} style={{ width: 34, height: 20 }} />}
      {it.items && <Icon n="chevR" s={13} style={{ color: 'var(--muted)' }} />}{it.ext && <Icon n="extern" s={14} style={{ color: 'var(--muted)' }} />}
    </button>
    if (!it.actions?.length) return button
    // Acciones secundarias de la fila: se muestran al pasar el puntero o con el foco, sin activar la fila.
    return <div key={it.label ?? i} className={'mi-row' + (it.checked ? ' checked' : '')}>{button}
      <span className="mi-acts">{it.actions.map(a => <MenuActionButton key={a.label} action={a} />)}</span></div>
  })}</>
}
/** Tooltip de una fila de menú, a la derecha de la fila y fuera del menú (el menú recorta lo que se sale de él). */
let menuTip: HTMLDivElement | undefined
let menuTipTimer: ReturnType<typeof setTimeout> | undefined
export function hideMenuTip() { clearTimeout(menuTipTimer); menuTip?.remove(); menuTip = undefined; removeEventListener('keydown', hideMenuTip, true); removeEventListener('pointerdown', hideMenuTip, true) }
/** Texto de una sola línea, o título seguido de líneas secundarias (separadas por salto de línea). `above` lo coloca encima de la fila en lugar de a su derecha. */
export function showMenuTip(text: string, row: HTMLElement, placement: 'right' | 'above' = 'right') {
  hideMenuTip()
  menuTipTimer = setTimeout(() => {
    if (!row.isConnected) return
    const box = row.getBoundingClientRect(), tip = document.createElement('div')
    tip.className = 'menu-tip'; tip.setAttribute('role', 'tooltip')
    const [title, ...rest] = text.split('\n')
    const first = document.createElement('div'); first.textContent = title!; tip.appendChild(first)
    if (rest.length) { const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = rest.join('\n'); tip.appendChild(sub) }
    tip.style.cssText = placement === 'above' ? `position:fixed;top:${box.top - 6}px;left:${Math.max(8, box.left)}px;transform:translateY(-100%)` : `position:fixed;top:${box.top + box.height / 2}px;left:${box.right + 6}px;transform:translateY(-50%)`
    document.body.appendChild(tip); menuTip = tip
    // Keep the whole tooltip inside the window: shift it back when its placement would cut it off.
    const fit = tip.getBoundingClientRect()
    const shift = (prop: 'left' | 'top', d: number) => { if (d) tip.style[prop] = `${parseFloat(tip.style[prop]) + d}px` }
    shift('left', fit.right > innerWidth - 8 ? innerWidth - 8 - fit.right : fit.left < 8 ? 8 - fit.left : 0)
    shift('top', fit.bottom > innerHeight - 8 ? innerHeight - 8 - fit.bottom : fit.top < 8 ? 8 - fit.top : 0)
    addEventListener('keydown', hideMenuTip, true); addEventListener('pointerdown', hideMenuTip, true)
  }, 350)
}
function MenuActionButton({ action }: { action: MenuAction }) {
  const [localOn, setOn] = useState(!!action.active)
  const current = useS(() => action.isActive?.())
  const on = current ?? localOn
  const label = on && action.activeLabel ? action.activeLabel : action.label
  return <button type="button" className={'mi-act' + (on ? ' on' : '')} aria-label={label} title={label} aria-pressed={action.toggle ? on : undefined}
    onMouseDown={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); if (action.toggle) setOn(!on); else closeMenu(); action.onClick() }}>
    <Icon n={action.icon} s={15} style={on && action.toggle ? { fill: 'currentColor' } : undefined} /></button>
}
export function MenuHost() {
  const m = useS(s => s.menu); const ref = useRef<HTMLDivElement>(null); const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [sub, setSub] = useState<{ it: MenuItem; x: number; y: number; al: number; ar: number } | null>(null); const subRef = useRef<HTMLDivElement>(null); const [subPos, setSubPos] = useState<{ left: number; top: number } | null>(null); const base = useRef<{ r: DOMRect; left: number; top: number; h: number } | null>(null)
  useLayoutEffect(() => {
    if (!m || !ref.current) { setPos(null); return }
    const r = ref.current.getBoundingClientRect()
    let left = Math.min(m.x, innerWidth - m.w - 8); left = Math.max(8, left)
    let top = m.up ? m.y - r.height : m.y; if (top + r.height > innerHeight - 8) top = Math.max(8, innerHeight - r.height - 8); if (top < 8) top = 8
    setPos({ left, top }); setSub(null); base.current = m.anchor ? { r: m.anchor.getBoundingClientRect(), left, top, h: r.height } : null
  }, [m])
  useLayoutEffect(() => {
    const el = subRef.current; if (!sub || !el) { setSubPos(null); return }
    const place = () => { const r = el.getBoundingClientRect(); let left = sub.ar + 4
      if (left + r.width > innerWidth - 8) left = sub.al - r.width - 4
      left = Math.max(8, Math.min(left, innerWidth - r.width - 8)); setSubPos({ left, top: Math.max(8, Math.min(sub.y, innerHeight - r.height - 8)) }) }
    place(); const ro = new ResizeObserver(place); ro.observe(el); return () => ro.disconnect()
  }, [sub])
  useEffect(() => {
    if (!m?.anchor) return
    const follow = () => {
      const b = base.current; if (!b || !m.anchor) return
      if (!m.anchor.isConnected) return closeMenu()
      const r = m.anchor.getBoundingClientRect(); setSub(null)
      setPos({ left: Math.max(8, Math.min(b.left + r.left - b.r.left, innerWidth - m.w - 8)), top: Math.max(8, Math.min(b.top + r.top - b.r.top, innerHeight - b.h - 8)) })
    }
    addEventListener('resize', follow); return () => removeEventListener('resize', follow)
  }, [m])
  useEffect(() => {
    if (!m) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && closeMenu()
    const c = (e: MouseEvent) => { const t = e.target as HTMLElement; if (!t.closest('.menu,.msub') && !m.anchor?.contains(t)) closeMenu() }
    addEventListener('keydown', k); addEventListener('mousedown', c); addEventListener('blur', closeMenu)
    return () => { removeEventListener('keydown', k); removeEventListener('mousedown', c); removeEventListener('blur', closeMenu) }
  }, [m])
  if (!m) return null
  return <>
    <div ref={ref} className={'menu' + (m.compact ? ' code-selector-menu' : '')} style={{ width: m.w, left: pos?.left ?? m.x, top: pos?.top ?? m.y, visibility: pos ? 'visible' : 'hidden' }} onContextMenu={e => e.preventDefault()}>
      <Items items={m.items} depth={0} onSub={(el, it) => { if (!el || !it) return setSub(null); const r = el.getBoundingClientRect(); setSub({ it, x: 0, y: r.top - 6, al: r.left, ar: r.right }) }} />
    </div>
    {sub && <div ref={subRef} className={'msub' + (m.compact ? ' code-selector-menu' : '')} style={{ width: sub.it.submenuWidth, left: subPos?.left ?? sub.ar + 4, top: subPos?.top ?? sub.y, visibility: subPos ? 'visible' : 'hidden', maxHeight: m.compact ? Math.min(innerHeight - 16, 360) : innerHeight - 16, overflow: 'auto' }}><Items items={sub.it.items!} depth={1} onSub={() => {}} /></div>}
  </>
}
export function Overlay({ children, onClose, cls }: { children: ReactNode; onClose?: () => void; cls?: string }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && (onClose ?? closeModal)(); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [onClose])
  return <div className="overlay" onMouseDown={e => e.target === e.currentTarget && (onClose ?? closeModal)()}>{children}</div>
}
export const Toasts = () => { const t = useS(s => s.toasts); return <div className="toasts">{t.map(x => <div key={x.id} className="toast">{x.text}</div>)}</div> }
export function ago(ts: number) {
  const m = (Date.now() - ts) / 60000
  if (m < 60) return 'ahora'; if (m < 1440) return `hace ${Math.floor(m / 60)} h`; const d = Math.floor(m / 1440); return d === 1 ? 'ayer' : d < 7 ? `hace ${d} d` : '10 dic'
}
