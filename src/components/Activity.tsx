import { useEffect } from 'react'
import { Icon } from '../icons'
import { Toggle } from './ui'
import { getState, isNarrow, openMenu, openModal, panelVisible, setPref, toast, useS } from '../store'

const SECTIONS = ['Objetivo', 'Uso', 'Conectores', 'Resultados', 'Cambios', 'Servidores', 'Tareas en segundo plano']
const arr = (k: string): string[] => getState().prefs[k] ?? []
export const actToggle = () => setPref('actOpen', !getState().prefs.actOpen)
function showMenu(el: HTMLElement) {
  const hidden = arr('actHidden')
  openMenu(el, [{ header: 'Mostrar' }, ...SECTIONS.map(n => ({ label: n, box: !hidden.includes(n), keep: true, onClick: () => { setPref('actHidden', hidden.includes(n) ? hidden.filter(x => x !== n) : [...hidden, n]); showMenu(el) } })),
    { sep: true }, { label: 'Restablecer valores predeterminados', onClick: () => setPref('actHidden', []) }], 280)
}
function Sec({ id, value, children }: { id: string; value?: React.ReactNode; children: React.ReactNode }) {
  const col = useS(s => (s.prefs.actCollapsed ?? []).includes(id))
  const flip = () => setPref('actCollapsed', col ? arr('actCollapsed').filter(x => x !== id) : [...arr('actCollapsed'), id])
  return <section className={'asec' + (col ? ' col' : '')}>
    <button className="ahd" onClick={flip} onContextMenu={e => { e.preventDefault(); showMenu(e.currentTarget) }} aria-expanded={!col}><span>{id}</span>{col && <Icon n="chevR" s={13} />}{col && <span className="aval">{value}</span>}</button>
    {!col && children}</section>
}
const Bar = ({ label, pct, sub, hot }: { label: string; pct: number; sub: string; hot?: boolean }) => <div className="abar"><div className="ar"><span>{label}</span><span>{pct}%</span></div><div className="trk"><i style={{ width: pct + '%', background: hot ? '#c2312d' : 'var(--toggle)' }} /></div><div className="asub">{sub}</div></div>

export function Activity({ cid }: { cid: string }) {
  const open = useS(s => !!s.prefs.actOpen); const pv = useS(panelVisible); const nar = useS(s => isNarrow(s)); const pw = useS(s => s.panel.w)
  const c = useS(s => s.convs.find(x => x.id === cid)); const hidden = useS(s => (s.prefs.actHidden ?? []) as string[]); const remote = useS(s => !!s.prefs.actRemote)
  const pop = pv || nar
  useEffect(() => { if (!open || !pop) return; const f = (e: MouseEvent) => { const t = e.target as HTMLElement; if (!t.closest('.act') && !t.closest('[aria-label="Panel de actividad"]') && !t.closest('.menu')) setPref('actOpen', false) }; addEventListener('mousedown', f); return () => removeEventListener('mousedown', f) }, [open, pop])
  if (!open || !c || c.runtime === 'pi') return null
  const show = (n: string) => !hidden.includes(n)
  const folder = c.env ?? 'proyecto'
  return <aside className={'act' + (pop ? ' pop' : '')} style={pop ? { right: (pv && !nar ? pw : 0) + 12 } : undefined} aria-label="Actividad de la sesión">
    <Sec id="Entorno" value={folder}>
      {c.where === 'Nube' ? <div className="actrow"><Icon n="cube" s={17} /><span className="t">{folder}</span><button className="ib" aria-label="Configurar entorno" onClick={() => openModal({ k: 'settings', s: 'Entorno' } as any)}><Icon n="gear2" s={16} /></button></div>
        : <div className="actrow"><Icon n="laptop" s={17} /><span className="t">Local</span><button className="ulink" onClick={() => toast('Entorno guardado')}>Guardar</button></div>}
      <div className="actrow"><Icon n="folder" s={17} /><span className="t">{folder} <small>· C:\Users\…\repos</small></span></div>
      <div className="actrow"><Icon n="branch" s={17} /><span className="t">{c.branch ?? 'main'}</span></div>
      <button className="actrow" onClick={() => toast('Instrucciones de la sesión (simulado)')}><Icon n="edit" s={17} /><span className="t">Instrucciones</span><small className="r">Agregar</small></button>
      <button className="actrow" onClick={() => toast('Memoria de la sesión (simulado)')}><Icon n="brain" s={17} /><span className="t">Memoria</span></button>
      <div className="actrow"><Icon n="laptop" s={17} /><span className="t">Remote Control</span><Toggle on={remote} onChange={v => setPref('actRemote', v)} /></div>
    </Sec>
    {show('Uso') && <Sec id="Uso" value={<>97% <span className="uring" /></>}>
      <div className="aln"><span>Límites de uso del plan · Pro</span><button onClick={() => openModal({ k: 'settings', s: 'Uso' } as any)}>Ver todo <Icon n="fwd" s={12} /></button></div>
      <Bar label="Límite de 5 horas" pct={28} sub="Se restablece a las 4:50 a.m." /><Bar label="Semanal · todos los modelos" pct={97} hot sub="Se restablece el vie, 7:00 a.m." />
      <div className="asub2">Esta sesión</div>
      <div className="ar2"><span>Tokens</span><span>{(c.msgs.length * 1.9 + 11.5).toFixed(1)} M</span></div><div className="ar2"><span>Acierto de caché</span><span>99%</span></div><div className="ar2"><span>Tiempo activo</span><span>13min</span></div>
    </Sec>}
    {show('Conectores') && <Sec id="Conectores" value="Conectados: 1"><div className="actrow"><span className="av2">M</span><span className="t">Melodya PostgreSQL Audit (read-only)</span></div></Sec>}
  </aside>
}
