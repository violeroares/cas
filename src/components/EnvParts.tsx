import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons'
import { getState, openMenu, toast } from '../store'
import { canRestoreFolderTrust, folderIsTrusted, folderRegistry, folderStatusLabel, onFolderTrustInvalidated, pickLocalFolder, restoreFolderTrust, workspaceOperation } from '../environment'
import type { FolderStatus, WorkspaceRecord, WorkspaceFolderInput } from '../environment-contract'
import { fetchEligibility } from '../worktree'
import type { WorktreeEligibility } from '../worktree-contract'
import './env-editor.css'

// Piezas compartidas por Nuevo entorno y Editar entorno (referencia: Claude Desktop).
//
// "Elegir…" registra una carpeta; la confianza se solicita al seleccionar el entorno para trabajar. Las carpetas ya
// conocidas se verifican con la inspección de solo lectura de Main antes de agregarlas. Quitar una carpeta del entorno no
// revoca su confianza (la revocación corresponde a E3.3).
// Prototipo: otras máquinas, memoria por entorno y variables de entorno.

export type SavedEnv = WorkspaceRecord
export interface FolderRow { path: string; folderId?: string; worktree: boolean; branch: string }

export const THIS_COMPUTER = 'Esta computadora'
export const OTHER_MACHINES = ['Ubuntu', 'CHRIS-PC']
const DEFAULT_BRANCH = 'main'
const BRANCH = /^[A-Za-z0-9._/-]{1,120}$/
const VARS_PLACEHOLDER = 'NODE_ENV=development\nGIT_AUTHOR_NAME=Tu nombre\n\n# Valores de varias líneas: van entre comillas\nCONFIG="clave1=valor1\nclave2=valor2"'
export const basename = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path
export const savedEnvs = (): SavedEnv[] => getState().prefs.envs ?? []
export const varCount = (text: string) => text.split('\n').filter(line => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)).length
export function toggleEnvPin(id: string) {
  const workspace = savedEnvs().find(item => item.id === id)
  if (workspace) void workspaceOperation({ action: 'favorite-workspace', workspaceId: id, favorite: !workspace.favorite })
}

/** Filas guardadas de un entorno, listas para FolderSection. */
export const rowsFrom = (env?: SavedEnv): FolderRow[] => (env?.folders ?? []).map(path => ({
  path, folderId: env?.folderIds?.[path], worktree: !!env?.worktrees?.[path], branch: env?.worktrees?.[path] || DEFAULT_BRANCH,
}))
/** Campos del entorno que salen de las filas de carpetas. */
export const folderFields = (rows: FolderRow[]): WorkspaceFolderInput[] => rows.map(r => ({
  ...(r.folderId ? { folderId: r.folderId } : { legacyPath: r.path }), ...(r.worktree ? { branch: r.branch } : {}),
}))

// Carpetas ya elegidas con el selector nativo en otros entornos o sesiones. Solo se ofrecen las que tienen referencia de Main.
// Carpetas del entorno: botón Agregar con su panel, filas con Worktree y rama, y quitar del entorno.
export function FolderSection({ rows, setRows, empty, disabled, title = 'Carpetas', optional = true }: {
  rows: FolderRow[]; setRows: (update: (rows: FolderRow[]) => FolderRow[]) => void; empty: ReactNode; disabled?: boolean; title?: string; optional?: boolean
}) {
  const [status, setStatus] = useState<Record<string, FolderStatus | undefined>>({})
  const [restoring, setRestoring] = useState<string>()
  const [pop, setPop] = useState<null | { kind: 'folders' } | { kind: 'branch'; path: string }>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const branchButtons = useRef<Record<string, HTMLButtonElement | null>>({})
  // Main decides whether each folder can start a worktree and which local branches exist; the editor only shows it.
  const [eligible, setEligible] = useState<Record<string, WorktreeEligibility | undefined>>({})
  const folderKey = rows.map(row => row.path + '|' + (row.folderId ?? '')).join('\n')
  useEffect(() => {
    let current = true
    void Promise.all(rows.map(async row => [row.path, row.folderId ? await fetchEligibility({ folderId: row.folderId }) : undefined] as const)).then(entries => { if (current) setEligible(Object.fromEntries(entries)) })
    return () => { current = false }
  }, [folderKey])

  // Estado actual de cada carpeta con referencia de Main (solo lectura).
  useEffect(() => {
    let current = true
    let generation = 0
    const refresh = () => {
      const request = ++generation
      void folderRegistry().then(result => {
        if (current && request === generation) setStatus(Object.fromEntries(rows.map(row => [row.path, result.find(item => item.path === row.path && item.folderId === row.folderId)?.status])))
      }, () => { if (current && request === generation) setStatus({}) })
    }
    refresh()
    const unsubscribe = onFolderTrustInvalidated(refresh)
    return () => { current = false; unsubscribe?.() }
  }, [rows])

  const addRow = (path: string, folderId: string) => {
    setRows(list => list.some(r => r.path === path) ? list.map(r => r.path === path ? { ...r, folderId } : r) : [...list, { path, folderId, worktree: false, branch: DEFAULT_BRANCH }])
  }
  const restore = async (folderId: string) => {
    if (restoring) return
    setRestoring(folderId)
    try { await restoreFolderTrust(folderId) } finally { setRestoring(undefined) }
  }
  const focusAdd = () => requestAnimationFrame(() => addButton.current?.focus())
  const choose = async () => {
    setPop(null)
    const selected = await pickLocalFolder(true)
    focusAdd()
    if (selected) addRow(selected.path, selected.selection.folderId)
  }
  const pickKnown = async (folder: { path: string; folderId: string }) => {
    setPop(null); focusAdd()
    const verified = (await folderRegistry().catch(() => [])).find(item => item.folderId === folder.folderId && (item.status.availability?.status === 'available' || item.status.trust === 'revoked' && item.status.availability?.reason === 'revoked'))
    if (verified) addRow(verified.path, verified.folderId)
    else toast('La carpeta no está disponible o cambió. Elegila nuevamente con «Elegir…».')
  }
  const patchRow = (path: string, patch: Partial<FolderRow>) => setRows(list => list.map(r => r.path === path ? { ...r, ...patch } : r))
  const statusForRow = (row: FolderRow) => row.folderId && status[row.path]?.selection.folderId === row.folderId ? status[row.path] : undefined

  return <>
    <div className="ee-hd"><span><b>{title}</b>{optional && <> <small>(opcional)</small></>}</span>
      <button ref={addButton} type="button" className={'btn ee-add' + (pop?.kind === 'folders' ? ' on' : '')} disabled={disabled} aria-haspopup="dialog" aria-expanded={pop?.kind === 'folders'}
        onClick={() => setPop(pop?.kind === 'folders' ? null : { kind: 'folders' })}><Icon n="plus" s={15} />Agregar</button></div>
    {rows.length ? <div className="ee-folders">{rows.map(row => {
      const state = statusForRow(row)
      return <div key={row.path} className={'ee-folder' + (!folderIsTrusted(state) ? ' off' : '')}>
        <Icon n="folder" s={17} />
        <span className="ee-ft"><span className="ee-fn" title={row.path}>{basename(row.path)}</span>
          <span className="ee-fs" title={row.path}>{row.path}</span><span className="ee-status">{folderStatusLabel(state)}</span></span>
        {row.folderId && canRestoreFolderTrust(state) && <button type="button" className="btn ee-restore" disabled={disabled || !!restoring} onClick={() => void restore(row.folderId!)}>Volver a confiar</button>}
        {row.worktree && <button ref={el => { branchButtons.current[row.path] = el }} type="button" className="ee-branch" aria-label={'Rama de inicio: ' + row.branch} aria-haspopup="dialog"
          onClick={() => setPop(pop?.kind === 'branch' && pop.path === row.path ? null : { kind: 'branch', path: row.path })}><span>{row.branch}</span><Icon n="chevD" s={11} /></button>}
        <label className="ee-wt" title={!row.worktree && eligible[row.path]?.ok === false ? (eligible[row.path] as { message: string }).message : 'Las sesiones nuevas de este entorno empiezan en un worktree de esta carpeta.'}><input type="checkbox" checked={row.worktree} disabled={!row.worktree && !(eligible[row.path]?.ok)}
          onChange={e => { const found = eligible[row.path]; patchRow(row.path, { worktree: e.target.checked, ...(e.target.checked && found?.ok ? { branch: found.repository.branches.includes(row.branch) ? row.branch : found.repository.current && found.repository.branches.includes(found.repository.current) ? found.repository.current : found.repository.branches[0]! } : {}) }) }} />
          <span className={'cbx' + (row.worktree ? ' on' : '')} aria-hidden>{row.worktree && <Icon n="check" s={13} />}</span>Worktree</label>
        <button type="button" className="ib ee-x" aria-label={'Quitar ' + basename(row.path) + ' del entorno'} title="Quitar del entorno. La confianza en la carpeta no cambia."
          onClick={() => setRows(list => list.filter(r => r.path !== row.path))}><Icon n="x" s={14} /></button>
      </div>
    })}</div> : <div className="ee-none">{empty}</div>}
    {pop?.kind === 'folders' && addButton.current && <Popover anchor={addButton.current} width={340} label="Agregar carpeta" onClose={() => setPop(null)}>
      <FolderPicker added={rows.filter(r => folderIsTrusted(statusForRow(r))).map(r => r.path)} onPick={pickKnown} onChoose={choose} /></Popover>}
    {pop?.kind === 'branch' && branchButtons.current[pop.path] && <Popover anchor={branchButtons.current[pop.path]!} width={360} label="Rama del worktree" align="left" onClose={() => setPop(null)}>
      <BranchPicker current={rows.find(r => r.path === pop.path)?.branch ?? DEFAULT_BRANCH} branches={(() => { const found = eligible[pop.path]; return found?.ok ? found.repository.branches : [] })()}
        onPick={branch => { patchRow(pop.path, { branch }); setPop(null) }} /></Popover>}
  </>
}

/** Selector «Ejecutar en». Las otras máquinas son prototipo: en Editar entorno se muestran deshabilitadas. */
export function RunInSelect({ value, onChange, othersEnabled }: { value: string; onChange: (machine: string) => void; othersEnabled?: boolean }) {
  const button = useRef<HTMLButtonElement>(null)
  const open = () => {
    const el = button.current; if (!el) return
    openMenu(el, [{ label: THIS_COMPUTER, checked: value === THIS_COMPUTER, onClick: () => onChange(THIS_COMPUTER) },
      ...(value !== THIS_COMPUTER && !OTHER_MACHINES.includes(value) ? [{ label: value, checked: true }] : []),
      { sep: true }, { header: 'Otras máquinas · prototipo' },
      ...OTHER_MACHINES.map(m => ({ label: m, checked: m === value, disabled: !othersEnabled, sub: othersEnabled ? 'Simulado: todavía no se conecta' : 'Todavía no disponible en CAS', onClick: () => onChange(m) }))], el.offsetWidth)
  }
  return <div className="ee-lab"><span id="ee-run">Ejecutar en</span>
    <button ref={button} type="button" className="ee-select" aria-haspopup="menu" aria-labelledby="ee-run ee-run-v" onClick={open}><span id="ee-run-v">{value}</span><Icon n="chevD" s={14} /></button></div>
}

export function NameField({ icon, value, onChange, invalid, error, autoFocus, onEnter }: { icon: string; value: string; onChange: (v: string) => void; invalid?: boolean; error?: string; autoFocus?: boolean; onEnter?: () => void }) {
  return <label className="ee-lab">Nombre<span className="ee-name"><i><Icon n={icon} s={15} /></i>
    <input className="input" autoFocus={autoFocus} placeholder="Mi app" value={value} aria-invalid={invalid || undefined} onChange={e => onChange(e.target.value)} onKeyDown={e => e.key === 'Enter' && onEnter?.()} /></span>
    {error && <small className="ee-err">{error}</small>}</label>
}

export function EnvCard({ title, sub, onClick }: { title: string; sub: string; onClick: () => void }) {
  return <button type="button" className="ee-card" onClick={onClick}><span>{title}<small>{sub}</small></span><Icon n="chevR" s={15} /></button>
}
export const varsSub = (vars: string, none: string) => { const n = varCount(vars); return n ? `${n} ${n === 1 ? 'definida' : 'definidas'} · prototipo, sin guardar` : none }

/** Encabezado de una subvista con volver y cerrar. */
export function SubHeader({ title, onBack, onClose }: { title: string; onBack?: () => void; onClose: () => void }) {
  return <div className={'hr' + (onBack ? ' ee-sub' : '')}>
    {onBack && <button className="ib" aria-label="Volver" onClick={onBack}><Icon n="chevL" s={16} /></button>}
    <h2>{title}</h2><button className="ib" onClick={onClose} aria-label="Cerrar"><Icon n="x" s={16} /></button></div>
}

export function ProtoNote({ children }: { children: ReactNode }) {
  return <p className="ee-proto"><Icon n="info" s={15} />{children}</p>
}

export function MemoryView({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  return <div className="modal mdl env-edit ee-wide" role="dialog" aria-label="Memoria">
    <SubHeader title="Memoria" onBack={onBack} onClose={onClose} />
    <p className="ee-desc">Notas que CAS guardará para las carpetas de este entorno. <span className="ee-tag">Prototipo</span></p>
    <div className="ee-mem">
      <aside><div className="ee-memh">Guardado por CAS</div><div className="ee-memnone">Todavía no hay notas</div>
        <div className="ee-memfoot">La memoria automática de CAS todavía no está disponible.</div></aside>
      <section className="ee-memempty"><Icon n="brain" s={22} /><b>Sin notas para este entorno</b>
        <span>CAS todavía no guarda memoria por entorno. Cuando esté disponible, acá podrás revisar, editar y eliminar cada nota.</span></section>
    </div>
  </div>
}

export function VarsView({ target, value, onChange, onBack, onClose }: { target: string; value: string; onChange: (v: string) => void; onBack: () => void; onClose: () => void }) {
  return <div className="modal mdl env-edit" role="dialog" aria-label="Variables de entorno">
    <SubHeader title="Variables de entorno" onBack={onBack} onClose={onClose} />
    <p className="ee-desc">Configurado para las sesiones iniciadas en {target}.</p>
    <textarea className="input ee-code" autoFocus spellCheck={false} aria-label="Variables de entorno" placeholder={VARS_PLACEHOLDER} value={value} onChange={e => onChange(e.target.value)} />
    <p className="ee-help">Una CLAVE=valor por línea, en formato .env. Pon entre comillas los valores que contengan #.</p>
    <ProtoNote>Prototipo: CAS todavía no guarda estas variables ni las pasa a las sesiones. No escribas claves reales.</ProtoNote>
    <div className="ee-foot"><span className="sp" /><button className="btn dark" onClick={onBack}>Listo</button></div>
  </div>
}

// Panel flotante anclado a un botón del modal. Se abre debajo; si no hay lugar, se acorta y luego sube.
// Escape lo cierra antes que el modal.
function Popover({ anchor, width, label, align = 'right', onClose, children }: { anchor: HTMLElement; width: number; label: string; align?: 'left' | 'right'; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; max: number } | null>(null)
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect(); const h = ref.current?.scrollHeight ?? 300
      const below = innerHeight - r.bottom - 14; const above = r.top - 14
      const up = below < Math.min(h, 220) && above > below
      const max = Math.max(140, up ? above : below)
      const left = align === 'right' ? r.right - width : r.left
      setPos({ left: Math.max(8, Math.min(left, innerWidth - width - 8)), top: up ? Math.max(8, r.top - 6 - Math.min(h, max)) : r.bottom + 6, max })
    }
    place(); addEventListener('resize', place); return () => removeEventListener('resize', place)
  }, [anchor, width, align])
  useEffect(() => {
    const down = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchor.contains(t)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); anchor.focus() } }
    addEventListener('mousedown', down); addEventListener('keydown', key, true)
    return () => { removeEventListener('mousedown', down); removeEventListener('keydown', key, true) }
  }, [anchor, onClose])
  return createPortal(<div ref={ref} className="ee-pop" role="dialog" aria-label={label} style={{ width, left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.max, visibility: pos ? 'visible' : 'hidden' }}>{children}</div>, document.body)
}

function useListKeys(size: number, pick: (i: number) => void) {
  const [sel, setSel] = useState(0)
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, size - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, sel - 1)) }
    else if (e.key === 'Enter' && size) { e.preventDefault(); pick(sel) }
  }
  return { sel: Math.min(sel, Math.max(0, size - 1)), setSel, onKeyDown }
}

function FolderPicker({ added, onPick, onChoose }: { added: string[]; onPick: (folder: { path: string; folderId: string }) => void; onChoose: () => void }) {
  const [q, setQ] = useState('')
  const [known, setKnown] = useState<{ path: string; folderId: string }[]>([])
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    let generation = 0
    const refresh = () => {
      const request = ++generation
      setKnown([]); setFailed(false); setLoading(true)
      void folderRegistry().then(items => { if (active && request === generation) setKnown(items.filter(item => item.status.availability?.status === 'available' || item.status.trust === 'revoked' && item.status.availability?.reason === 'revoked').map(item => ({ path: item.path, folderId: item.folderId }))) },
        () => { if (active && request === generation) setFailed(true) }).finally(() => { if (active && request === generation) setLoading(false) })
    }
    refresh()
    const unsubscribe = onFolderTrustInvalidated(refresh)
    return () => { active = false; unsubscribe?.() }
  }, [])
  const l = q.trim().toLowerCase()
  const list = known.filter(f => !added.includes(f.path) && (basename(f.path).toLowerCase().includes(l) || f.path.toLowerCase().includes(l)))
    .sort((a, b) => basename(a.path).localeCompare(basename(b.path)))
  const keys = useListKeys(list.length + 1, i => i < list.length ? onPick(list[i]) : onChoose())
  return <>
    <div className="ee-ps"><input autoFocus placeholder="Buscar" aria-label="Buscar carpetas" value={q} onChange={e => { setQ(e.target.value); keys.setSel(0) }} onKeyDown={keys.onKeyDown} /></div>
    <div className="ee-pl" role="listbox" aria-label="Carpetas conocidas">
      {list.map((f, i) => <button key={f.path} type="button" role="option" aria-selected={i === keys.sel} className={'ee-po' + (i === keys.sel ? ' on' : '')} title={f.path}
        onMouseEnter={() => keys.setSel(i)} onClick={() => onPick(f)}>{basename(f.path)}</button>)}
      {!list.length && <div className="ee-pe">{loading ? 'Cargando carpetas…' : failed ? 'No se pudieron consultar las carpetas.' : l ? 'Sin resultados' : 'Todavía no hay otras carpetas elegidas en CAS.'}</div>}
    </div>
    <div className="msep" />
    <button type="button" className={'ee-po ee-choose' + (keys.sel === list.length ? ' on' : '')} onMouseEnter={() => keys.setSel(list.length)} onClick={onChoose}><Icon n="folder" s={17} />Elegir…</button>
  </>
}

// Ramas locales reales del repositorio, leídas por Main. Los cambios sin confirmar no se trasladan al worktree.
function BranchPicker({ current, branches, onPick }: { current: string; branches: string[]; onPick: (branch: string) => void }) {
  const [q, setQ] = useState('')
  const typed = q.trim()
  const rows = branches.filter(b => b.toLowerCase().includes(typed.toLowerCase()))
  const keys = useListKeys(rows.length, i => onPick(rows[i]))
  return <>
    <div className="ee-ps"><input autoFocus placeholder="Buscar ramas…" aria-label="Buscar ramas" value={q} onChange={e => { setQ(e.target.value); keys.setSel(0) }} onKeyDown={keys.onKeyDown} /></div>
    <div className="ee-pl" role="listbox" aria-label="Iniciar worktree desde">
      <div className="mhd">Iniciar worktree desde</div>
      {rows.map((b, i) => <button key={b} type="button" role="option" aria-selected={b === current} className={'ee-po ee-mono' + (i === keys.sel ? ' on' : '')}
        onMouseEnter={() => keys.setSel(i)} onClick={() => onPick(b)}>
        <span className="t">{b}</span>
        {b === current && <Icon n="check" s={16} className="chk" />}</button>)}
    </div>
    <div className="ee-pe ee-pnote">Los cambios sin confirmar no se trasladan al worktree.</div>
  </>
}
