import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import { catalogModel, useCatalog } from '../catalog'
import { openMenu, setPref, toast, useS } from '../store'
import { useChat } from '../chat-state'
import { contextCapacity, contextFigures, percentText, type ContextPart } from '../context-usage'

const FIX: [string, string, number][] = [['#e8742f', 'Herramientas MCP', 39.5], ['#16b48e', 'Herramientas del sistema', 19.7], ['#f0a800', 'Prompt del sistema', 10], ['#7d7d7d', 'Skills', 7.7], ['#8f8f8f', 'Instrucciones del servidor MCP', 3.5]]
const LISTS: Record<string, [string, string[]]> = { mcp: ['Herramientas MCP', '68'].length ? ['68', ['postgres_query', 'postgres_connect', 'postgres_list_databases', 'postgres_db_context', '… 64 más']] : ['', []], skills: ['51', ['web-design-guidelines', 'code-review', 'simplify', 'loop', '… 47 más']], def: ['169', ['Notebook', 'Monitor', 'WebSearch', 'CronCreate', '… 165 más']] }
const fmt = (n: number) => n >= 100 ? n.toFixed(1) + ' k' : n.toFixed(1).replace(/\.0$/, '') + ' k'
export function ctxStats(cid: string | undefined, nmsgs: number, compacted: boolean, limit: number) {
  const fixed = FIX.reduce((a, x) => a + x[2], 0); const msgs = compacted ? 12 : 60 + nmsgs * 6.5
  const buffer = limit * 0.0825; const used = msgs + fixed; return { msgs, fixed, buffer, used, free: Math.max(0, limit - used - buffer), pct: Math.min(100, used / limit * 100) }
}
export function ContextMeter({ cid, pending = false }: { cid?: string; pending?: boolean }) {
  const [open, setOpen] = useState(false); const [exp, setExp] = useState<string | null>(null); const ref = useRef<HTMLDivElement>(null)
  const n = useS(s => s.convs.find(c => c.id === cid)?.msgs.length ?? 0); const comp = useS(s => !!s.prefs['ctxc_' + cid]); const lim = useS(s => (s.prefs.ctxLimit ?? 400) as number)
  const st = ctxStats(cid, n, comp, lim)
  // En una sesión de Pi las cifras vienen de Main; lo que no se conoce se muestra como «—» y qué
  // cifra es estimada o qué capacidad es teórica se consulta en su descripción emergente.
  const modelId = useS(s => s.convs.find(x => x.id === cid)?.model ?? s.defaults.model)
  useCatalog() // la capacidad cambia cuando se actualiza el catálogo
  const real = contextFigures(useChat(pending ? cid : undefined, 'code').context, modelId, contextCapacity(catalogModel(modelId)))
  const na = '—'
  const amount = (v: number | undefined) => v === undefined ? na : fmt(v / 1000)
  const usedTip = real.used === undefined ? undefined : real.usedApproximate ? 'Estimado' : 'Informado por el proveedor'
  const capacityTip = real.capacity === undefined ? undefined : real.theoretical ? 'Capacidad máxima teórica del modelo' : real.observed ? 'Capacidad efectiva observada en la última carga' : real.served ? 'Capacidad con la que el servidor sirve el modelo' : 'Capacidad efectiva'
  const derivedTip = real.percent === undefined ? undefined : real.theoretical ? 'Estimado sobre la capacidad máxima teórica del modelo'
    : real.usedApproximate ? 'Calculado con una ocupación estimada' : 'Calculado con el consumo informado por el proveedor'
  const partTip = 'Estimado: reparto proporcional del total'
  const part = (name: ContextPart) => {
    const item = real.categories?.[name]
    return { value: amount(item?.tokens), share: item?.percent === undefined ? na : percentText(item.percent, item.exactPercent!),
      valueTip: item && partTip, shareTip: item?.percent === undefined ? undefined : partTip }
  }
  const free = real.free === undefined ? undefined : 100 - Math.min(100, real.percent!)
  const shown: Record<string, ReturnType<typeof part>> = { 'Mensajes': part('messages'), 'Prompt del sistema': part('system'), 'Herramientas del sistema': part('tools'),
    'Espacio libre': { value: amount(real.free), share: free === undefined ? na : percentText(free, real.free! / real.capacity! * 100), valueTip: derivedTip, shareTip: derivedTip } }
  const percent = real.percent === undefined ? na : Math.round(real.percent) > 0 ? Math.round(real.percent) + '%' : percentText(real.percent, real.exactPercent!)
  const pct = pending ? real.percent ?? 0 : st.pct
  const tokens = (v?: number) => !v ? na : v >= 1e6 ? +(v / 1e6).toFixed(1) + ' M' : Math.round(v / 1e3) + ' k'
  useEffect(() => { if (!open) return; const f = (e: MouseEvent) => { const t = e.target as HTMLElement; if (!ref.current?.contains(t) && !t.closest('.menu')) setOpen(false) }; const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); addEventListener('mousedown', f); addEventListener('keydown', k); return () => { removeEventListener('mousedown', f); removeEventListener('keydown', k) } }, [open])
  const row = (c: string, l: string, v: number, dim?: boolean) => <div className={'cx-r' + (dim ? ' dim' : '')}><i style={{ background: c }} /><span className="l">{l}</span><span className="v" title={pending ? shown[l]?.valueTip : undefined}>{pending ? shown[l]?.value ?? na : fmt(v)}</span><span className="p" title={pending ? shown[l]?.shareTip : undefined}>{pending ? shown[l]?.share ?? na : (v / lim * 100).toFixed(1) + '%'}</span></div>
  const exr = (k: string, l: string) => <div key={k}><button className="cx-e" disabled={pending || undefined} onClick={() => setExp(exp === k ? null : k)}><Icon n={exp === k ? 'chevD' : 'chevR'} s={13} /><span className="l">{l}</span><span className="v">{pending ? na : LISTS[k][0]}</span></button>{exp === k && !pending && <div className="cx-l">{LISTS[k][1].map(x => <div key={x}>{x}</div>)}</div>}</div>
  return <div className="ctxw" ref={ref}>
    <button className={'ctxm' + (open ? ' open' : '')} aria-label="Contexto" data-tip={pending ? real.percent === undefined ? 'Contexto' : `Contexto: ${percent} usado` : `Contexto: ${Math.round(st.pct)}% usado`} data-tipr="" data-tipup="" onClick={() => setOpen(!open)}><i style={{ width: Math.max(14, Math.min(100, pct)) + '%', background: pct > 90 ? '#c2312d' : pct > 70 ? '#f0a000' : '#2c6bd8' }} /></button>
    {open && <div className={'ctxp' + (pending ? ' pending' : '')} role="dialog" aria-label="Contexto">
      <h3>Contexto</h3>
      <div className="cx-h">{pending ? <><span title={derivedTip}>{percent} usado</span><span><span title={usedTip}>{amount(real.used)}</span> / <span title={capacityTip}>{tokens(real.capacity)}</span></span></> : <><span>{Math.round(st.pct)}% usado</span><span>{fmt(st.used)} / {lim} k</span></>}</div>
      <div className="cx-bar">{pending ? ([['messages', '#2c6bd8'], ['tools', '#16b48e'], ['system', '#f0a800']] as const).map(([name, color]) => <i key={name} style={{ width: (real.categories?.[name].width ?? 0) + '%', background: color }} />) : <><i style={{ width: st.msgs / lim * 100 + '%', background: '#2c6bd8' }} />{FIX.map(f => <i key={f[1]} style={{ width: f[2] / lim * 100 + '%', background: f[0] }} />)}<i style={{ width: st.buffer / lim * 100 + '%', background: '#c9c9c9' }} /></>}</div>
      <div className="cx-ac"><span>Compactar automáticamente</span>{pending ? <button disabled>{na}<Icon n="chevD" s={14} /></button> : <button onClick={e => openMenu(e.currentTarget, [200, 400, 800].map(x => ({ label: `Automático (${x} k)`, checked: x === lim, onClick: () => setPref('ctxLimit', x) })), 220)}>Automático ({lim} k)<Icon n="chevD" s={14} /></button>}</div>
      <p>Un valor más bajo consume menos de tu límite. Claude resume antes los mensajes más antiguos.</p>
      {row('#2c6bd8', 'Mensajes', st.msgs)}{FIX.map(f => row(f[0], f[1], f[2]))}
      <div style={{ height: 22 }} />{row('#c9c9c9', 'Búfer de compactación automática', st.buffer)}{row('#ececec', 'Espacio libre', st.free)}
      <div className="cx-r dim"><i style={{ background: '#c9c9c9' }} /><span className="l">Herramientas MCP (diferidas)</span><span className="v">{pending ? na : '90.2 k'}</span><span className="p">—</span></div>
      <div className="cx-r dim"><i style={{ background: '#c9c9c9' }} /><span className="l">Herramientas del sistema (diferidas)</span><span className="v">{pending ? na : '20.5 k'}</span><span className="p">—</span></div>
      <div style={{ height: 10 }} />{exr('mcp', 'Herramientas MCP')}{exr('skills', 'Skills')}{exr('def', 'Herramientas MCP (diferidas)')}
      <div className="cx-f"><span>{pending ? na : fmt(st.free + st.buffer * 0)} hasta la compactación aut…</span><button disabled={pending || undefined} onClick={pending ? undefined : () => { setPref('ctxc_' + cid, true); toast('Sesión compactada') }}>Compactar sesión</button></div>
      {!pending && <div className="cx-n">{comp ? 'Compactado hace unos segundos' : 'Compactado hace 27 minutos'}</div>}
    </div>}
  </div>
}
