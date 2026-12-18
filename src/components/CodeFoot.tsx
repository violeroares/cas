import { Icon } from '../icons'
import { middleEllipsis } from '../middle-ellipsis'
import { getState, go, openMenu, openModal, set, toast, updateConv, useS } from '../store'
import { busyChatIds, useBusyChats } from '../chat-state'
import { pickLocalFolder, resolveWorkspaceSelection, workspaceOperation } from '../environment'
import { savedEnvs, THIS_COMPUTER } from './EnvParts'
import type { Conv, MenuItem } from '../types'
import type { WorkspaceRecord, WorkspaceSelection } from '../environment-contract'
import { headLabel, useGit } from '../git'
import { branchChangeRequest, canChangeBranch, otherSessionRunning } from '../git-branch'
import './code-session.css'

// Selectores del pie de una sesión de Code: carpeta o entorno, dónde se ejecuta y rama.
// Las acciones que todavía no tienen servicio real quedan visibles y deshabilitadas.
export function CodeFoot({ c, busy }: { c: Conv; busy?: boolean }) {
  const envs = useS(s => s.prefs.envs ?? []) as ReturnType<typeof savedEnvs>
  const workspace = c.workspaceId ? envs.find(env => env.id === c.workspaceId) : undefined
  const label = c.env ?? 'proyecto'
  // Sesiones reales: la rama sale de Git. Sin repositorio o sin datos confirmados no se muestra ninguna rama.
  const live = c.runtime === 'pi'
  const git = useGit(live ? c : undefined, { branches: true })
  const branch = live ? headLabel(git.status) : c.branch ?? 'main'
  const convs = useS(s => s.convs)
  const busyChats = useBusyChats()
  const environments = useS(s => s.prefs.envs ?? []) as WorkspaceRecord[]
  // Choosing a branch asks the agent to change it. Only with confirmed state and nothing running on the same working tree.
  const canSwitch = live && canChangeBranch(git.status, !!busy, otherSessionRunning(c, convs, busyChats, environments))
  const switchTo = (name: string) => {
    // Re-check at click time: the menu may have been open while a run started.
    if (!canChangeBranch(git.status, !!busy, otherSessionRunning(c, getState().convs, busyChatIds(), environments))) { toast('No se puede cambiar de rama mientras hay una ejecución en curso o una operación de Git sin terminar.'); return }
    // Like Claude Desktop: the request goes to the composer so the user can edit it and decides when to send it.
    const text = branchChangeRequest(name)
    set(s => ({ drafts: { ...s.drafts, [c.id]: s.drafts[c.id] ? s.drafts[c.id] + '\n' + text : text } }))
  }
  const folderIds = c.folderIds ?? (c.folderId ? [c.folderId] : [])
  const open = (el: HTMLButtonElement, items: MenuItem[], w: number) => {
    el.classList.add('open'); openMenu(el, items, w, true)
    const i = setInterval(() => { if (getState().menu?.anchor !== el) { el.classList.remove('open'); clearInterval(i) } }, 150)
  }
  const choose = async (selection: WorkspaceSelection) => {
    const selected = await resolveWorkspaceSelection(selection)
    if (!selected) return
    updateConv(c.id, { workspaceId: selected.workspaceId, folderId: selected.folderId, folderIds: selected.folderIds, folder: selected.folder, env: selected.env, where: 'Local' })
  }
  const pick = async (add: boolean) => {
    const selected = await pickLocalFolder()
    if (!selected) return
    await choose({ folderIds: add ? [...new Set([...folderIds, selected.selection.folderId])] : [selected.selection.folderId] })
  }
  const copy = (text: string, done: string) => { void navigator.clipboard?.writeText(text).then(() => toast(done), () => toast('No se pudo copiar.')) }

  const folderMenu = (e: React.MouseEvent<HTMLButtonElement>) => open(e.currentTarget, [
    ...(workspace ? [{ label: 'Editar entorno', onClick: () => openModal({ k: 'editEnv', workspaceId: workspace.id }) }] : []),
    { label: 'Mostrar en el Explorador', disabled: true },
    ...(workspace?.repos.length ? [{ label: 'Abrir repositorio en GitHub', disabled: true }] : []),
    { sep: true },
    { label: 'Copiar ruta', disabled: !c.folder, onClick: () => c.folder && copy(c.folder, 'Ruta copiada') },
    { label: 'Cambiar carpeta…', disabled: !!busy, onClick: () => void pick(false) },
    { label: 'Agregar carpeta…', disabled: !!busy, onClick: () => void pick(true) },
    { sep: true },
    { label: 'Abrir en el panel de terminal', disabled: true },
  ], 300)

  const startIn = async (workspaceId: string) => {
    if (await workspaceOperation({ action: 'select-workspace', selection: { workspaceId } })) go({ n: 'home' }, 'code')
  }
  const whereMenu = (e: React.MouseEvent<HTMLButtonElement>) => open(e.currentTarget, [
    { icon: 'cloud', label: 'Continuar en la nube', disabled: true },
    { icon: 'plus', label: 'Nueva sesión', onClick: () => go({ n: 'home' }, 'code') },
    { icon: 'cube', label: 'Nueva sesión en', submenuWidth: 240, items: envs.length
      ? envs.map(env => ({ icon: 'cube', label: env.name, disabled: env.kind !== 'Local' || env.machine !== THIS_COMPUTER, onClick: () => void startIn(env.id) }))
      : [{ label: 'Sin entornos guardados', disabled: true }] },
  ], 330)

  const branchMenu = (e: React.MouseEvent<HTMLButtonElement>) => open(e.currentTarget, [
    { label: 'Cambiar rama', trail: 'Se lo pide a CAS', submenuWidth: 360, items: [{ search: true, label: 'Buscar ramas…' },
      ...(live ? (git.branches ?? []).filter(item => !item.remote).map(item => ({ label: item.name, find: true, checked: item.current, disabled: item.current || !canSwitch, onClick: () => switchTo(item.name) })) : c.branch ? [{ label: c.branch, find: true, checked: true, disabled: true }] : [])] },
    { label: 'Copiar nombre de rama', disabled: !branch, onClick: () => branch && copy(branch, 'Nombre de rama copiado') },
  ], 330)

  return <span className="fl code-foot">
    <button className="fsel" onClick={folderMenu} title={c.folder}><Icon n={workspace ? 'cube' : 'folder'} s={15} />{middleEllipsis(label)}</button>
    <button className="fsel" onClick={whereMenu}><Icon n={c.where === 'Nube' ? 'cloud' : 'laptop'} s={15} />{c.where ?? 'Local'}</button>
    {branch && <button className="fsel" onClick={branchMenu}><Icon n="branch" s={15} />{branch}</button>}
  </span>
}
