import { useEffect } from 'react'
import { Icon } from '../icons'
import { hideMenuTip, showMenuTip, Toggle } from './ui'
import { headLabel, useGit, useGithubUrl } from '../git'
import { openWorktree, revealFolder, useWorktreeInfo, worktreeTooltip } from '../worktree'
import { gitSelection } from '../git-target'
import { useBusyChats, useChat, useChatPhase } from '../chat-state'
import { formatActiveTime, formatTokens } from '../execution-model'
import { folderMenuItems } from './CodeFoot'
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

const rowTip = (text: string | undefined) => text ? { onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showMenuTip(text, e.currentTarget, 'above'), onMouseLeave: hideMenuTip, onClick: hideMenuTip } : {}

export function Activity({ cid }: { cid: string }) {
  const open = useS(s => !!s.prefs.actOpen); const pv = useS(panelVisible); const nar = useS(s => isNarrow(s)); const pw = useS(s => s.panel.w)
  // `useS` caches by store state: a selector that depends on `cid` would stay stale when only the prop changes.
  const convs = useS(s => s.convs); const c = convs.find(x => x.id === cid); const hidden = useS(s => (s.prefs.actHidden ?? []) as string[]); const remote = useS(s => !!s.prefs.actRemote)
  const pop = pv || nar
  // Hooks go before the early return below: the panel opens and closes without changing the hook order.
  const git = useGit(open && c?.runtime === 'pi' ? c : undefined, { diff: true })
  useEffect(() => { if (!open || !pop) return; const f = (e: MouseEvent) => { const t = e.target as HTMLElement; if (!t.closest('.act') && !t.closest('[aria-label="Panel de actividad"]') && !t.closest('.menu')) setPref('actOpen', false) }; addEventListener('mousedown', f); return () => removeEventListener('mousedown', f) }, [open, pop])
  // The worktree of a real Code session lives in Main; it is re-read when a run ends.
  const busyNow = useBusyChats().includes(c?.id ?? '')
  const worktree = useWorktreeInfo(c?.id, open && c?.runtime === 'pi' && c.kind === 'code', busyNow + ':' + (useChatPhase(c?.id) === 'preparing'))
  const github = useGithubUrl(c?.runtime === 'pi' && c.kind === 'code' ? c : undefined)
  const envList = useS(s => (s.prefs.envs ?? []) as Array<{ id: string }>)
  const stats = useChat(open && c?.runtime === 'pi' ? c.id : undefined, 'code').stats
  if (!open || !c) return null
  const show = (n: string) => !hidden.includes(n)
  const noFolder = c.runtime === 'pi' && c.kind === 'code' && !c.workspaceId && !c.folder && !c.folderId && !c.folderIds?.length
  const folder = noFolder ? 'Elegir carpeta...' : c.env ?? 'proyecto'
  // Sesiones de Pi: datos reales de la sesión; las cifras que CAS todavía no mide se muestran como desconocidas.
  const live = c.runtime === 'pi'
  const branch = live ? headLabel(git.status) : c.branch ?? 'main'
  // Detached HEAD: the short commit stands in for the branch name, and the full commit is what gets copied.
  const detached = live && git.status?.head.detached ? git.status.head.commit ?? undefined : undefined
  const copyBranch = detached ? { label: 'Copiar commit', onClick: () => void navigator.clipboard?.writeText(detached).then(() => toast('Commit copiado'), () => toast('No se pudo copiar.')) }
    : { label: 'Copiar nombre de rama', disabled: !branch, onClick: () => branch && void navigator.clipboard?.writeText(branch).then(() => toast('Nombre de rama copiado'), () => toast('No se pudo copiar.')) }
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
        : <div className="actrow" {...rowTip(live ? 'Sesión local\nSe ejecuta con los permisos de tu usuario del sistema operativo.' : undefined)}><Icon n="laptop" s={19} /><span className="t">Local</span><button className="ulink" disabled={live || undefined} onClick={live ? undefined : () => toast('Entorno guardado')}>Guardar</button></div>}
      {live && c.kind === 'code' ? <button type="button" className="actrow pick" {...rowTip('Carpeta de trabajo\n' + (c.folder ?? ''))} onClick={e => { hideMenuTip(); openMenu(e.currentTarget, folderMenuItems(c, busyNow, worktree?.linked ? worktree : undefined, (envList as any[]).find(env => env.id === c.workspaceId), github, true), 300) }}><Icon n="folder" s={19} /><span className="t loc" title={live ? c.folder : undefined}><span className="fname">{folder}</span>{(!live || parent) && <small className="floc">· {live ? parent! : 'C:\\Users\\…\\repos'}</small>}</span></button>
        : <div className="actrow"><Icon n="folder" s={19} /><span className="t loc" title={live ? c.folder : undefined}><span className="fname">{folder}</span>{(!live || parent) && <small className="floc">· {live ? parent! : 'C:\\Users\\…\\repos'}</small>}</span></div>}
      {worktree?.linked ? <button type="button" className="actrow pick" {...rowTip('Rama\n' + worktreeTooltip(worktree, branch, detached))} onClick={e => { hideMenuTip(); openMenu(e.currentTarget, [
        copyBranch,
        { label: 'Copiar ruta del worktree', disabled: !worktree.path, onClick: () => void navigator.clipboard?.writeText(worktree.path).then(() => toast('Ruta copiada'), () => toast('No se pudo copiar.')) },
        { sep: true },
        { label: 'Mostrar en el Explorador', disabled: !worktree.usable, onClick: () => void openWorktree(c.id, 'explorer') },
        { label: 'Abrir en terminal', disabled: !worktree.usable, onClick: () => void openWorktree(c.id, 'terminal') },
      ], 280) }}><Icon n="worktree" s={19} /><span className="t">{branch ?? worktree.branch}</span><small className="r">Worktree</small></button>
        : branch && (live && c.kind === 'code' ? <button type="button" className="actrow pick" {...rowTip('Rama\n' + branch)} onClick={e => { hideMenuTip(); openMenu(e.currentTarget, [copyBranch,
          { sep: true }, { label: 'Abrir en terminal', disabled: !gitSelection(c), onClick: () => { const selection = gitSelection(c)?.selection; if (selection) void revealFolder(selection, c.folderId, 'terminal') } }], 240) }}><Icon n="branch" s={19} /><span className="t">{branch}</span></button>
          : <div className="actrow"><Icon n="branch" s={19} /><span className="t">{branch}</span></div>)}
      <button className="actrow" disabled={live || undefined} onClick={live ? undefined : () => toast('Instrucciones de la sesión (simulado)')}><Icon n="edit" s={19} /><span className="t">Instrucciones</span><small className="r">Agregar</small></button>
      <button className="actrow" disabled={live || undefined} onClick={live ? undefined : () => toast('Memoria de la sesión (simulado)')}><Icon n="brain" s={19} /><span className="t">Memoria</span></button>
      <div className="actrow"><Icon n="laptop" s={19} /><span className="t">Remote Control</span><Toggle on={!live && remote} disabled={live} onChange={v => setPref('actRemote', v)} /></div>
    </Sec>
    {show('Uso') && <Sec id="Uso" value={live ? na : <>97% <span className="uring" /></>}>
      <div className="aln"><span>Límites de uso del plan · Pro</span><button onClick={() => openModal({ k: 'settings', s: 'Uso' } as any)}>Ver todo <Icon n="fwd" s={12} /></button></div>
      {live ? <><Bar label="Límite de 5 horas" sub={na} /><Bar label="Semanal · todos los modelos" sub={na} /></>
        : <><Bar label="Límite de 5 horas" pct={28} sub="Se restablece a las 4:50 a.m." /><Bar label="Semanal · todos los modelos" pct={97} hot sub="Se restablece el vie, 7:00 a.m." /></>}
      <div className="asub2">Esta sesión</div>
      <div className="ar2" {...rowTip(live && stats?.tokensPartial ? 'Total parcial\nAlgunas respuestas no informaron su consumo.' : undefined)}><span>Tokens</span><span>{!live ? (c.msgs.length * 1.9 + 11.5).toFixed(1) + ' M' : stats?.tokens === undefined ? na : (stats.tokensPartial ? '≥ ' : '') + formatTokens(stats.tokens)}</span></div><div className="ar2"><span>Acierto de caché</span><span>{live ? na : '99%'}</span></div><div className="ar2" {...rowTip(live && stats?.activePartial ? 'Total parcial\nAlgunas ejecuciones no tienen duración registrada.' : undefined)}><span>Tiempo activo</span><span>{!live ? '13min' : stats?.activeMs === undefined ? na : (stats.activePartial ? '≥ ' : '') + formatActiveTime(stats.activeMs)}</span></div>
    </Sec>}
    {show('Conectores') && <Sec id="Conectores" value={live ? na : 'Conectados: 1'}>{live ? <div className="actrow"><span className="t" style={{ color: 'var(--muted)' }}>{na}</span></div>
      : <div className="actrow"><span className="av2">M</span><span className="t">Melodya PostgreSQL Audit (read-only)</span></div>}</Sec>}
    {show('Cambios') && changes && <Sec id="Cambios" value={statText}>
      <div className="actrow chg"><Icon n="diff" s={22} /><span className="t" title={c.folder}><span className="rn">{folder}</span>{stat}</span><button className="btn prb" disabled aria-label="Crear PR (pendiente)">Crear PR<i /><Icon n="chevD" s={12} /></button></div>
    </Sec>}
  </aside>
}
