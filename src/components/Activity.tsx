import { useEffect } from 'react'
import { Icon } from '../icons'
import { abbreviatePath } from '../middle-ellipsis'
import { Toggle } from './ui'
import { headLabel, useGit } from '../git'
import { getState, isNarrow, openMenu, openModal, panelVisible, setPref, toast, togglePanel, useS } from '../store'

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
    <button className="ahd" onClick={flip} onContextMenu={e => { e.preventDefault(); showMenu(e.currentTarget) }} aria-expanded={!col}><span>{id}</span><Icon n={col ? 'chevR' : 'chevD'} s={13} className={col ? undefined : 'ahv'} />{col && <span className="aval">{value}</span>}</button>
    {!col && children}</section>
}
const Bar = ({ label, pct, sub, hot }: { label: string; pct?: number; sub: string; hot?: boolean }) => <div className="abar"><div className="ar"><span>{label}</span><span>{pct === undefined ? '—' : pct + '%'}</span></div><div className="trk"><i style={{ width: (pct ?? 0) + '%', background: hot ? '#c2312d' : 'var(--toggle)' }} /></div><div className="asub">{sub}</div></div>

export function Activity({ cid }: { cid: string }) {
  const open = useS(s => !!s.prefs.actOpen); const pv = useS(panelVisible); const nar = useS(s => isNarrow(s)); const pw = useS(s => s.panel.w)
  // `useS` caches by store state: a selector that depends on `cid` would stay stale when only the prop changes.
  const convs = useS(s => s.convs); const c = convs.find(x => x.id === cid); const hidden = useS(s => (s.prefs.actHidden ?? []) as string[]); const remote = useS(s => !!s.prefs.actRemote)
  const pop = pv || nar
  // Hooks go before the early return below: the panel opens and closes without changing the hook order.
  const git = useGit(open && c?.runtime === 'pi' ? c : undefined, { diff: true })
  useEffect(() => { if (!open || !pop) return; const f = (e: MouseEvent) => { const t = e.target as HTMLElement; if (!t.closest('.act') && !t.closest('[aria-label="Panel de actividad"]') && !t.closest('.menu')) setPref('actOpen', false) }; addEventListener('mousedown', f); return () => removeEventListener('mousedown', f) }, [open, pop])
  if (!open || !c) return null
  const show = (n: string) => !hidden.includes(n)
  const folder = c.env ?? 'proyecto'
  // Sesiones de Pi: datos reales de la sesión; las cifras que CAS todavía no mide se muestran como desconocidas.
  const live = c.runtime === 'pi'
  const branch = live ? headLabel(git.status) : c.branch ?? 'main'
  const parent = live && c.folder ? c.folder.replace(/[\\/][^\\/]*[\\/]?$/, '') || c.folder : undefined
  const na = '—'
  // Cambios: datos reales de Git contra HEAD (staged y unstaged) más las líneas de archivos nuevos sin seguimiento. Los binarios o archivos no legibles no se cuentan.
  const changes = live && git.status && git.diff ? git.diff.files.reduce((t, f) => ({ added: t.added + (f.added ?? 0), removed: t.removed + (f.removed ?? 0) }), { added: git.diff.untrackedAdded, removed: 0 }) : undefined
  const counts = changes && <><span className="dpl">+{changes.added.toLocaleString('en-US')}</span>{' '}<span className="dmi">−{changes.removed.toLocaleString('en-US')}</span></>
  const statText = changes && <span className="dstat plain">{counts}</span>
  const stat = changes && <button type="button" className="dstat" data-tip="Abrir cambios" data-kbd="Ctrl+Mayús+D" data-tipup="" onClick={() => togglePanel('changes')}>{counts}</button>
  return <aside className={'act' + (pop ? ' pop' : '')} style={pop ? { right: (pv && !nar ? pw : 0) + 12 } : undefined} aria-label="Actividad de la sesión">
    <Sec id="Entorno" value={folder}>
      {c.where === 'Nube' ? <div className="actrow"><Icon n="cube" s={19} /><span className="t">{folder}</span><button className="ib" aria-label="Configurar entorno" onClick={() => openModal({ k: 'settings', s: 'Entorno' } as any)}><Icon n="gear2" s={16} /></button></div>
        : <div className="actrow"><Icon n="laptop" s={19} /><span className="t">Local</span><button className="ulink" disabled={live || undefined} onClick={live ? undefined : () => toast('Entorno guardado')}>Guardar</button></div>}
      <div className="actrow"><Icon n="folder" s={19} /><span className="t loc" title={live ? c.folder : undefined}><span className="fname">{folder}</span>{(!live || parent) && <small className="floc">· {live ? abbreviatePath(parent!) : 'C:\\Users\\…\\repos'}</small>}</span></div>
      {branch && <div className="actrow"><Icon n="branch" s={19} /><span className="t">{branch}</span></div>}
      <button className="actrow" disabled={live || undefined} onClick={live ? undefined : () => toast('Instrucciones de la sesión (simulado)')}><Icon n="edit" s={19} /><span className="t">Instrucciones</span><small className="r">Agregar</small></button>
      <button className="actrow" disabled={live || undefined} onClick={live ? undefined : () => toast('Memoria de la sesión (simulado)')}><Icon n="brain" s={19} /><span className="t">Memoria</span></button>
      <div className="actrow"><Icon n="laptop" s={19} /><span className="t">Remote Control</span><Toggle on={!live && remote} disabled={live} onChange={v => setPref('actRemote', v)} /></div>
    </Sec>
    {show('Uso') && <Sec id="Uso" value={live ? na : <>97% <span className="uring" /></>}>
      <div className="aln"><span>Límites de uso del plan · Pro</span><button onClick={() => openModal({ k: 'settings', s: 'Uso' } as any)}>Ver todo <Icon n="fwd" s={12} /></button></div>
      {live ? <><Bar label="Límite de 5 horas" sub={na} /><Bar label="Semanal · todos los modelos" sub={na} /></>
        : <><Bar label="Límite de 5 horas" pct={28} sub="Se restablece a las 4:50 a.m." /><Bar label="Semanal · todos los modelos" pct={97} hot sub="Se restablece el vie, 7:00 a.m." /></>}
      <div className="asub2">Esta sesión</div>
      <div className="ar2"><span>Tokens</span><span>{live ? na : (c.msgs.length * 1.9 + 11.5).toFixed(1) + ' M'}</span></div><div className="ar2"><span>Acierto de caché</span><span>{live ? na : '99%'}</span></div><div className="ar2"><span>Tiempo activo</span><span>{live ? na : '13min'}</span></div>
    </Sec>}
    {show('Conectores') && <Sec id="Conectores" value={live ? na : 'Conectados: 1'}>{live ? <div className="actrow"><span className="t" style={{ color: 'var(--muted)' }}>{na}</span></div>
      : <div className="actrow"><span className="av2">M</span><span className="t">Melodya PostgreSQL Audit (read-only)</span></div>}</Sec>}
    {show('Cambios') && changes && <Sec id="Cambios" value={statText}>
      <div className="actrow chg"><Icon n="diff" s={22} /><span className="t" title={c.folder}><span className="rn">{folder}</span>{stat}</span><button className="btn prb" disabled aria-label="Crear PR (pendiente)">Crear PR<i /><Icon n="chevD" s={12} /></button></div>
    </Sec>}
  </aside>
}
