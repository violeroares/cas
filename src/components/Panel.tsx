import { useState } from 'react'
import { Icon } from '../icons'
import { ARTIFACTS } from '../data'
import { getState, isDocked, isNarrow, panelVisible, set, togglePanel, useS } from '../store'
import type { PanelTab } from '../types'
import { ProjectPanel } from '../views/Project'
import { IB } from './ui'
import { useGit, type GitDiffView } from '../git'

const T: Record<PanelTab, [string, string, string]> = { changes: ['Cambios', 'diff', 'Ctrl+Mayús+D'], browser: ['Navegador', 'browser', 'Ctrl+Mayús+B'], files: ['Archivos', 'folder', 'Ctrl+Mayús+F'], terminal: ['Terminal', 'terminal', 'Ctrl+|'], sidechat: ['Chat lateral', 'sidechat', 'Ctrl+Ñ'], tasks: ['Tareas en segundo plano', 'bgtasks', ''], doc: ['Documentos', 'file', ''], sheet: ['Hoja de cálculo', 'list', ''], slides: ['Diapositivas', 'monitor', ''], data: ['Datos', 'gauge', ''], design: ['Diseño', 'palette', ''], board: ['Pizarra', 'pen', ''] }
const CREATE: [PanelTab, string, string][] = [['doc', 'Documentos', '#dbe8f8'], ['sheet', 'Hoja de cálculo', '#d9f0e4'], ['slides', 'Diapositivas', '#fbe3d6'], ['data', 'Datos', '#fbdcdc'], ['design', 'Diseño', '#e6e0f8'], ['board', 'Pizarra', '#fbdde8']]
function Term() {
  const [lines, setL] = useState(['PS C:\\proyecto> ']); const [v, setV] = useState('')
  const run = (c: string) => { const out = c === 'ls' ? 'src  package.json  README.md' : c === 'clear' ? '' : c.trim() ? `'${c}' no se reconoce (terminal simulada)` : ''; setL(c === 'clear' ? [] : [...lines.slice(0, -1), 'PS C:\\proyecto> ' + c, ...(out ? [out] : []), 'PS C:\\proyecto> ']); setV('') }
  return <div className="term"><div className="o">{lines.join('\n')}</div><div className="l">$<input aria-label="Comando" value={v} onChange={e => setV(e.target.value)} onKeyDown={e => e.key === 'Enter' && run(v)} /></div></div>
}
const LINE: Record<string, string> = { '+': 'a', '-': 'd', '@': 'h' }
/** Hunk lines of each file of a unified patch, in patch order (the file order matches `git diff --numstat`). */
function hunks(patch: string): string[][] {
  const files: string[][] = []
  let current: string[] | undefined, inside = false
  for (const line of patch.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) { current = []; files.push(current); inside = false; continue }
    if (!current) continue
    if (line.startsWith('@@')) inside = true
    if (inside && !line.startsWith('\\')) current.push(line)
  }
  return files
}
function Diff({ diff }: { diff: GitDiffView }) {
  const sections = hunks(diff.patch)
  return <div style={{ padding: '10px 0' }}>
    {diff.files.map((f, i) => <div key={f.path + i}>
      <div className="dl h">{f.path}   {f.binary ? 'binario' : `+${f.added ?? 0} −${f.removed ?? 0}`}</div>
      {(sections[i] ?? []).map((l, j) => <div key={j} className={'dl ' + (LINE[l[0] ?? ''] ?? '')}>{l}</div>)}
    </div>)}
    {diff.untracked.map(f => <div key={'u' + f} className="dl h">{f}   sin seguimiento</div>)}
    {diff.truncated && <div className="dl h">Vista parcial: hay más cambios de los que se muestran.</div>}
  </div>
}
// Cambios de la sesión de Code: estado y diferencias reales de Git. Las sesiones de demostración conservan su ejemplo.
function Changes() {
  const conv = useS(s => s.view.n === 'conv' ? s.convs.find(c => c.id === (s.view as { id: string }).id) : undefined)
  const git = useGit(conv, { diff: true })
  if (conv && conv.runtime !== 'pi') return <div style={{ padding: '10px 0' }}><div className="dl h">src/auth/login.ts   +9 −2</div>{['@@ -38,6 +38,13 @@', ' const next = location.state?.from', '-  navigate("/")', '+  navigate(next ?? "/", { replace: true })', '+  sessionStorage.removeItem("returnTo")', ' }'].map((l, i) => <div key={i} className={'dl ' + (l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : l[0] === '@' ? 'h' : '')}>{l}</div>)}</div>
  if (!git.enabled) return <div className="empty">Abrí una sesión de Code con una carpeta para ver sus cambios.</div>
  if (git.loading && !git.status) return null
  if (git.reason === 'not-repository') return <div className="empty">Esta carpeta no es un repositorio Git.</div>
  if (git.reason === 'git-unavailable') return <div className="empty">Git no está disponible en este equipo.</div>
  if (!git.status || !git.diff) return <div className="empty">No se pudieron leer los cambios de Git.</div>
  if (!git.diff.files.length && !git.diff.untracked.length) return <div className="empty">Sin cambios.</div>
  return <Diff diff={git.diff} />
}
function Rs() {
  return <div className="prs" onMouseDown={() => { const mv = (e: MouseEvent) => set(s => ({ panel: { ...s.panel, w: Math.max(300, Math.min(innerWidth - 420 - (isDocked(getState()) ? getState().sidebarW : 0), innerWidth - e.clientX)) } })); const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up) }; addEventListener('mousemove', mv); addEventListener('mouseup', up) }} />
}
export function Panel() {
  const p = useS(s => s.panel); const mode = useS(s => s.mode); const vis = useS(panelVisible); const nar = useS(s => isNarrow(s)); const view = useS(s => s.view); const [url, setUrl] = useState('http://localhost:5173')
  if (!vis) return null
  if (view.n === "project") return <div className={"panel proj" + (nar ? " full" : "")} style={nar ? undefined : { width: Math.max(300, Math.min(p.w, innerWidth - 420 - (isDocked(getState()) ? getState().sidebarW : 0))) }}>{!nar && <Rs />}<ProjectPanel key={view.id} id={view.id} /></div>
  const active = p.active && p.tabs.includes(p.active) ? p.active : null
  const close = (t: PanelTab) => set(s => { const tabs = s.panel.tabs.filter(x => x !== t); return { panel: { ...s.panel, tabs, active: tabs[tabs.length - 1] ?? null } } })
  const body = !active && mode === "chat" ? <div className="pempty chatp"><div className="lst"><div className="cap">Crea algo nuevo</div><div className="g2">{CREATE.map(([k, l, bg]) => <button key={k} onClick={() => togglePanel(k)}><span className="sq" style={{ background: bg }}><Icon n={T[k][1]} s={15} /></span>{l}</button>)}</div><button style={{ marginTop: 22 }} onClick={() => togglePanel("browser")}><span className="sq" style={{ background: "var(--hover)" }}><Icon n="globe" s={15} /></span>Navegador<span className="k">Ctrl+Mayús+B</span></button><div className="cap" style={{ marginTop: 34 }}>Abre un archivo, artefacto o página para verlo aquí.</div></div></div>
    : !active ? <div className="pempty"><div className="lst">{(Object.keys(T) as PanelTab[]).slice(0, 6).map(k => <button key={k} onClick={() => togglePanel(k)}><Icon n={T[k][1]} s={19} />{T[k][0]}<span className="k">{T[k][2]}</span></button>)}</div></div>
    : active === 'changes' ? <Changes />
    : active === 'browser' ? <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}><div style={{ padding: 8, display: 'flex', gap: 6 }}><input className="input" value={url} onChange={e => setUrl(e.target.value)} aria-label="URL" /></div><iframe title="Vista previa" sandbox="allow-scripts" style={{ flex: 1, border: 0, background: '#fff' }} srcDoc={ARTIFACTS[2].html} /></div>
    : ['doc', 'sheet', 'slides', 'data', 'design', 'board'].includes(active) ? <div className="empty">{T[active][0]}: espacio de trabajo simulado.</div> : active === 'sidechat' ? <div className="empty">Haz una pregunta rápida sin interrumpir la sesión.</div> : active === 'tasks' ? <div className="empty">No hay tareas en segundo plano.</div> : active === 'files' ? <div style={{ padding: 10 }}>{['src/', '  auth/', '    login.ts', '    guard.tsx', 'package.json', 'README.md'].map((f, i) => <div key={i} className="item sm" style={{ whiteSpace: 'pre' }}><Icon n={f.endsWith('/') ? 'folder' : 'file'} s={14} />{f.trim()}</div>)}</div> : <Term />
  return <div className={"panel" + (nar ? " full" : "") + (!nar && !['library', 'projects', 'plugins', 'explore', 'scheduled'].includes(view.n) ? " top" : "")} style={nar ? undefined : { width: p.w }}>{!nar && <Rs />}
    <div className="ph"><IB icon="plus" tip="Nueva pestaña" onClick={() => set(s => ({ panel: { ...s.panel, active: null } }))} />{p.tabs.map(t => <button key={t} className={'ptab' + (t === active ? ' on' : '')} onClick={() => set(s => ({ panel: { ...s.panel, active: t } }))}><Icon n={T[t][1]} s={14} />{T[t][0]}<span role="button" aria-label="Cerrar pestaña" onClick={e => { e.stopPropagation(); close(t) }}><Icon n="x" s={11} /></span></button>)}</div>
    <div className="pb">{body}</div></div>
}
