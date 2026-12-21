import { chatPermissionMode, codePermissionMode, provisionalChatTitle } from './chat-contract'
import { onChatTitle, renameChat, sendChat, stopChat } from './chat-state'
import { modelEffort, selectableModels } from './catalog'
import { looksLikeChatImage, type ChatAttachment, type ChatUpload } from './chat-contract'
import type { PersistenceBridge, UiState } from './persistence-contract'
import { useRef, useSyncExternalStore } from 'react'
import type { Block, Conv, Kind, MenuItem, MenuState, Modal, Mode, Msg, PanelTab, PFile, Project, Theme, View } from './types'
import { ENVIRONMENTS, PLUGINS, mkProject } from './data'

export interface ChatDraftFile { id: string; name: string; file: File; url?: string; text?: string }

export interface State {
  theme: Theme; mode: Mode; view: View; history: View[]; fwd: View[]
  sidebarPref: boolean; drawerOpen: boolean; sidebarPeek: boolean; sidebarW: number; w: number; maximized: boolean
  convs: Conv[]; projects: Project[]; plugins: typeof PLUGINS
  panel: { open: boolean; w: number; tabs: PanelTab[]; active: PanelTab | null }
  modal: Modal | null; menu: MenuState | null; toasts: { id: string; text: string }[]
  running: Record<string, boolean>; drafts: Record<string, string>
  chatDraftFiles: Record<string, ChatDraftFile[]>
  collapsed: Record<string, boolean>
  defaults: { model: string; effort: string; perm: string; where: string; env: string; folder?: string; folderId?: string; folderIds?: string[]; workspaceId?: string }
  profileAvatar: string | null
  prefs: Record<string, any>
  scheduled: { id: string; name: string; when: string; on: boolean }[]
  unread: boolean; panelFull: boolean
}
const defaults: State = {
  theme: 'system', mode: 'chat', view: { n: 'home' }, history: [], fwd: [], sidebarPref: true, drawerOpen: false, sidebarPeek: false,
  sidebarW: Math.min(420, Math.max(260, Math.round(innerWidth * 0.19))), w: innerWidth, maximized: false,
  convs: [], projects: [], plugins: [],
  panel: { open: false, w: 480, tabs: [], active: null }, modal: null, menu: null, toasts: [], running: {}, drafts: {}, chatDraftFiles: {},
  collapsed: { pinned: false, recents: false }, defaults: { model: '', effort: '', perm: 'Automático', where: 'Local', env: 'Sin proyecto' },
  profileAvatar: null,
  prefs: { uiFont: 'Predeterminada · Sistema', respFont: 'Coincidir con la interfaz', width: 'Estrecho', zoom: '100%', motion: 'Sistema', contrast: 'Sistema', toasts: 'Cerrar automáticamente',
    virtual: true, scrollSend: true, hotkeys: true, memory: true, trainData: false, location: false, webSearch: true, artifacts: true, thinking: true, notif: true, sound: false, greet: true,
    startup: false, tray: true, quick: true, autoUpdate: true, keepAwake: false, remote: false, branchPrefix: 'claude/', autoArchive: true, hooks: true, instr: '', fullName: '', callMe: '', work: 'Seleccionar', twoStep: false, breaks: true },
  scheduled: [], unread: true, panelFull: false,
}
let state: State = defaults
const persistentFields = ['theme', 'mode', 'sidebarPref', 'sidebarW', 'panel', 'collapsed', 'defaults',
  'prefs', 'convs', 'projects', 'drafts', 'scheduled'] as const
const desktop = (window as Window & { desktop?: { persist: PersistenceBridge; onOpenConversation?: (listener: (id: string, kind: 'chat' | 'code') => void) => void } }).desktop
let canPersist = false
let saving = Promise.resolve()
let pending: UiState = {}
let saveError = false

export async function initStore() {
  if (!desktop?.persist) return []
  const result = await desktop.persist({ action: 'load' })
  if (result.error) throw new Error(result.error)
  const stored = result.state as Partial<State> | undefined
  if (stored) state = {
    ...defaults, ...stored, prefs: { ...defaults.prefs, ...stored.prefs },
    defaults: { ...defaults.defaults, ...stored.defaults }, w: innerWidth,
  }
  if (ENVIRONMENTS.includes(state.defaults.env) && !state.defaults.folderId && !state.prefs.envs?.some((env: { name: string }) => env.name === state.defaults.env)) {
    state = { ...state, defaults: { ...state.defaults, env: 'Sin proyecto' } }
  }
  canPersist = true
  return result.enabledModels ?? []
}

function saveState(changes: UiState) {
  if (!canPersist || !desktop || (!Object.keys(changes).length && !Object.keys(pending).length)) return
  Object.assign(pending, changes)
  saving = saving.then(async () => {
    if (!Object.keys(pending).length) return
    const batch = pending
    pending = {}
    try {
      const result = await desktop.persist({ action: 'save', changes: batch })
      if (result.error) throw new Error('Save failed')
      saveError = false
    } catch {
      pending = { ...batch, ...pending }
      if (!saveError) { saveError = true; toast('No se pudo guardar la configuración de CAS.') }
    }
  })
}
export async function flushStore() {
  await saving
  saveState({})
  await saving
  if (Object.keys(pending).length) throw new Error('Unsaved settings')
}
const subs = new Set<() => void>()
export const getState = () => state
export function set(p: Partial<State> | ((s: State) => Partial<State>)) {
  const previous = state
  state = { ...state, ...(typeof p === 'function' ? p(state) : p) }
  const changes = Object.fromEntries(persistentFields.filter(key => state[key] !== previous[key]).map(key => [key, state[key]]))
  saveState(changes)
  subs.forEach(f => f())

}
// WARNING: the result is cached by store state, not by selector. A selector that reads props or other values captured from the component
// (an id, a conversation, a project...) returns the previous value when only those inputs change, because the store itself did not change.
// Select the whole collection and look the item up during render, or give the component a `key` (as ConvView, ProjectView and ProjectPanel do).
// Tech debt: revisit this hook (see ROADMAP).
export function useS<T>(sel: (s: State) => T): T {
  const c = useRef<{ s: State; v: T } | null>(null)
  const get = () => {
    if (c.current && c.current.s === state) return c.current.v
    const v = sel(state); const p = c.current?.v as any
    const same = c.current && (Object.is(p, v) || (v && p && typeof v === 'object' && typeof p === 'object' && !Array.isArray(v) && Object.keys(v as any).length === Object.keys(p).length && Object.keys(v as any).every(k => Object.is((v as any)[k], p[k]))))
    c.current = { s: state, v: same ? p : v }; return c.current.v
  }
  return useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb) } }, get)
}
export const uid = () => Math.random().toString(36).slice(2, 10)
export const NARROW = 768
export const isNarrow = (s: State) => s.w < NARROW
export const isDocked = (s: State) => s.sidebarPref && !isNarrow(s)

export function go(v: View, mode?: Mode) {
  set(s => ({ panel: v.n === 'project' && !isNarrow(s) ? { ...s.panel, open: true, w: Math.max(s.panel.w, 480) } : s.view.n === 'project' ? { ...s.panel, open: false } : s.panel, view: v, mode: mode ?? s.mode, history: [...s.history, s.view].slice(-60), fwd: [], menu: null, drawerOpen: false, sidebarPeek: false }))
}
// A clicked notification opens its conversation, closing whatever dialog was on top.
desktop?.onOpenConversation?.((id, kind) => {
  if (!getState().convs.some(c => c.id === id)) return
  set({ modal: null })
  go({ n: 'conv', id }, kind)
})
export const back = () => set(s => s.history.length ? { view: s.history[s.history.length - 1], history: s.history.slice(0, -1), fwd: [s.view, ...s.fwd], menu: null } : {})
export const forward = () => set(s => s.fwd.length ? { view: s.fwd[0], fwd: s.fwd.slice(1), history: [...s.history, s.view], menu: null } : {})
export function setMode(m: Mode) { set(s => ({ mode: m, view: { n: 'home' }, history: [...s.history, s.view], panel: { ...s.panel, open: false }, menu: null })) }
export function toggleSidebar() { peekCancel(); set(s => isNarrow(s) ? { drawerOpen: !s.drawerOpen, sidebarPeek: false } : { sidebarPref: !s.sidebarPref, sidebarPeek: false }) }
/** Sidebar cerrada: al pasar el mouse sobre su botón se muestra encima del contenido y se oculta al salir; el clic la deja abierta. */
let peekTimer: ReturnType<typeof setTimeout> | undefined
const peekCancel = () => { if (peekTimer) clearTimeout(peekTimer); peekTimer = undefined }
export function peekStart() { peekCancel(); set(s => isDocked(s) || s.drawerOpen ? {} : { sidebarPeek: true }) }
export const peekHold = peekCancel
export function peekEnd() {
  peekCancel()
  peekTimer = setTimeout(function close() {
    // Con un menú o diálogo abierto desde la barra no se oculta debajo de ellos.
    if (getState().menu || getState().modal) { peekTimer = setTimeout(close, 300); return }
    peekTimer = undefined; set({ sidebarPeek: false })
  }, 220)
}
export function toast(text: string) {
  const id = uid(); set(s => ({ toasts: [...s.toasts, { id, text }] }))
  setTimeout(() => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })), 3000)
}
export const openModal = (m: Modal) => set({ modal: m, menu: null })
export const closeModal = () => set({ modal: null })
export const closeMenu = () => set({ menu: null })
export function openMenu(anchor: HTMLElement | { x: number; y: number }, items: MenuItem[], w = 260, up = false, compact = false) {
  if (anchor instanceof HTMLElement) { const r = anchor.getBoundingClientRect(); set({ menu: { x: r.left, y: up ? r.top - 8 : r.bottom + (compact ? 6 : 8), w, items, anchor, up, compact } }) }
  else set({ menu: { x: anchor.x, y: anchor.y, w, items, compact } })
}
export const panelVisible = (s: State) => isNarrow(s) ? s.panelFull : s.panel.open
export function togglePanel(tab?: PanelTab) {
  set(s => {
    const nar = isNarrow(s)
    if (!tab) return nar ? { panelFull: !s.panelFull, drawerOpen: false } : { panel: { ...s.panel, open: !s.panel.open } }
    const has = s.panel.tabs.includes(tab)
    return { panelFull: nar ? true : s.panelFull, drawerOpen: false, panel: { ...s.panel, open: true, tabs: has ? s.panel.tabs : [...s.panel.tabs, tab], active: tab } }
  })
}
export function updateConv(id: string, p: Partial<Conv>) { set(s => ({ convs: s.convs.map(c => c.id === id ? { ...c, ...p } : c) })) }
onChatTitle((id, title) => {
  const current = getState().convs.find(c => c.id === id)
  if (current && (current.titleSource !== 'manual' || title.titleSource === 'manual') && (current.title !== title.title || current.titleSource !== title.titleSource)) updateConv(id, title)
})
export async function renameConversation(id: string, title: string) {
  const conversation = getState().convs.find(c => c.id === id)
  if (conversation?.runtime !== 'pi') { updateConv(id, { title }); return }
  if (!await renameChat(id, title, conversation.kind === 'code' ? 'code' : 'chat')) toast('No se pudo cambiar el nombre de la conversación.')
}
export function createConv(kind: Kind, init: Partial<Conv> = {}) {
  const s = getState()
  const runtime = init.runtime ?? (kind === 'chat' || kind === 'code' ? (init.msgs?.length || init.projectId ? 'prototype' : 'pi') : undefined)
  const id = runtime === 'pi' && kind === 'chat' ? init.id ?? crypto.randomUUID() : runtime === 'pi' ? crypto.randomUUID() : uid()
  const c: Conv = { id, kind, title: 'Nueva conversación', runtime, msgs: [], updated: Date.now(), model: s.defaults.model, effort: s.defaults.effort, perm: s.defaults.perm,
    ...(kind === 'code' ? { perm: codePermissionMode(s.prefs.codePermission), env: s.defaults.env, where: s.defaults.where, folder: s.defaults.folder, folderId: s.defaults.folderId, folderIds: s.defaults.folderIds, workspaceId: s.defaults.workspaceId, branch: 'main' } : {}), ...init }
  set(st => ({ convs: [c, ...st.convs] })); go({ n: 'conv', id }, kind === 'code' ? 'code' : 'chat'); return id
}
export function deleteConv(id: string) {
  const conversation = getState().convs.find(c => c.id === id)
  if (conversation?.runtime === 'pi') stopChat(id, conversation.kind === 'code' ? 'code' : 'chat')
  if (getState().chatDraftFiles[id]) set(s => {
    const chatDraftFiles = { ...s.chatDraftFiles }
    delete chatDraftFiles[id]
    return { chatDraftFiles }
  })
  set(s => ({ convs: s.convs.filter(c => c.id !== id) })); const s = getState(); if (s.view.n === 'conv' && s.view.id === id) go({ n: 'home' }); toast('Eliminado') }
// Contexto elegido en el modal Nuevo proyecto: repositorios y carpetas vinculadas van al entorno; archivos, carpetas subidas y artefactos, a Contexto.
export interface NewProjectContext { repos: string[]; folders: string[]; files: PFile[] }
export function createProject(name: string, desc: string, ctx?: NewProjectContext) {
  const id = uid(); const base = mkProject({ id, name, desc, chat: [] })
  const project = ctx ? { ...base, files: [...ctx.files, ...base.files],
    env: { ...base.env, repos: [...new Set([...base.env.repos, ...ctx.repos])], folders: ctx.folders.length ? [...new Set(ctx.folders)] : base.env.folders, defaultFolder: 0 } } : base
  set(s => ({ projects: [project, ...s.projects] })); go({ n: 'project', id }); toast('Proyecto creado')
}
export function updateProject(id: string, p: Partial<Project>) { set(s => ({ projects: s.projects.map(x => x.id === id ? { ...x, ...p, updated: Date.now() } : x) })) }
export const setPref = (k: string, v: any) => set(s => ({ prefs: { ...s.prefs, [k]: v } }))

const REPLIES = [
  'Claro. Te lo explico paso a paso:\n\n1. Define el objetivo con claridad.\n2. Divide el problema en partes pequeñas.\n3. Valida cada parte antes de integrar.\n\n¿Quieres que profundice en alguno de los puntos?',
  'Aquí tienes un ejemplo:\n\n```ts\nexport function sum(a: number, b: number) {\n  return a + b\n}\n```\n\nPuedo añadir pruebas o adaptarlo a tu caso.',
  'Veo tres opciones:\n\n- **A:** más rápida, menos flexible.\n- **B:** más trabajo inicial, escala mejor.\n- **C:** híbrida.\n\nMi recomendación es la **B** si esperas crecimiento.',
]
const timers: Record<string, number[]> = {}
function patch(cid: string, mid: string, fn: (b: Block[]) => Block[]) {
  set(s => ({ convs: s.convs.map(c => c.id !== cid ? c : { ...c, updated: Date.now(), msgs: c.msgs.map(m => m.id === mid ? { ...m, blocks: fn(m.blocks) } : m) }) }))
}
export function stop(cid: string) {
  const conversation = getState().convs.find(c => c.id === cid)
  if (conversation?.runtime === 'pi') { stopChat(cid, conversation.kind === 'code' ? 'code' : 'chat'); return }
  (timers[cid] || []).forEach(clearTimeout); timers[cid] = []; set(s => ({ running: { ...s.running, [cid]: false } })) }

/** `worktree` goes only with a send: Main creates the worktree on the first message of a session and ignores it once the session is linked. */
export const chatScope = (c: Conv, send = false) => c.kind === 'code' ? {
  folderIds: c.workspaceId ? [] : c.folderIds ?? (c.folderId ? [c.folderId] : []), workspaceId: c.workspaceId, mode: codePermissionMode(c.perm),
  ...(send && c.worktree && c.branch ? { worktree: { baseRef: c.branch } } : {}),
} : { folderIds: c.folderIds ?? (c.folderId ? [c.folderId] : []), mode: chatPermissionMode(c.perm) }

export function sendPiMessage(c: Conv, text: string, uploads?: ChatUpload[], attachments?: ChatAttachment[], rejected?: (id: string) => void) {
  const kind = c.kind === 'code' ? 'code' : 'chat'
  if (kind === 'code' && c.where && c.where !== 'Local') { toast('En esta etapa Code solo puede trabajar sobre carpetas locales.'); return false }
  const model = selectableModels().find(entry => entry.id === c.model)
  if (!model) { toast('Seleccioná un modelo habilitado y disponible.'); return false }
  if (uploads?.some(file => looksLikeChatImage(file.name, file.mimeType)) && !model.input?.includes('image')) {
    toast('El modelo seleccionado no admite imágenes o no declara esa capacidad.')
    return false
  }
  // Keep earlier prototype history separate from the newly created Pi session.
  const id = c.runtime === 'pi' ? c.id : createConv(kind, {
    runtime: 'pi', title: c.title, model: c.model, effort: c.effort, perm: kind === 'code' ? codePermissionMode(c.perm) : chatPermissionMode(c.perm), folder: c.folder, folderId: c.folderId, folderIds: c.folderIds, workspaceId: c.workspaceId, ...(kind === 'code' ? { where: c.where, env: c.env, branch: c.branch } : {}),
  })
  const effort = modelEffort(model, c.effort, getState().prefs.modelEfforts?.[model.id])
  const restore = rejected ? () => rejected(id) : () => set(s => ({ drafts: { ...s.drafts, [id]: s.drafts[id] ? text + '\n\n' + s.drafts[id] : text } }))
  if (!sendChat(id, model.id, effort, text, uploads, attachments, restore, chatScope(c, true), kind)) return false
  const now = new Date()
  const provisional = c.title === 'Nueva conversación' && c.titleSource !== 'manual' ? { title: provisionalChatTitle(text), titleSource: 'provisional' as const } : {}
  updateConv(id, { ...provisional, updated: now.getTime() })
  return true
}

export function send(cid: string, text: string, images: string[] = []) {
  const s0 = getState(); const c = s0.convs.find(x => x.id === cid); if (!c || (!text.trim() && !images.length) || s0.running[cid]) return
  if (c.kind === 'code' || c.kind === 'chat' && c.runtime !== 'prototype' && (c.runtime === 'pi' || !c.projectId)) {
    if (!text.trim() || images.length) return false
    return sendPiMessage(c, text)
  }
  const mid = uid()
  const um: Msg = { id: uid(), role: 'user', blocks: [{ t: 'text', text }], images: images.length ? images : undefined }, am: Msg = { id: mid, role: 'assistant', blocks: [] }
  set(s => ({ running: { ...s.running, [cid]: true }, drafts: { ...s.drafts, [cid]: '' }, convs: s.convs.map(x => x.id === cid ? { ...x, title: x.msgs.length ? x.title : text.slice(0, 50) || 'Imagen', msgs: [...x.msgs, um, am], updated: Date.now() } : x) }))
  const steps: [number, () => void][] = []; let t = 400
  const add = (dt: number, fn: () => void) => { t += dt; steps.push([t, fn]) }
  add(0, () => patch(cid, mid, b => [...b, { t: 'thinking', text: 'Analizando la petición y decidiendo el mejor enfoque.', done: false }]))
  if (c.kind !== 'chat') {
    add(900, () => patch(cid, mid, b => [...b, { t: 'todos', items: [{ text: 'Explorar', done: false }, { text: 'Aplicar cambios', done: false }, { text: 'Verificar', done: false }] }]))
    add(700, () => patch(cid, mid, b => [...b, { t: 'tool', name: 'list_directory', arg: c.folder || '.', status: 'run' }]))
    add(1000, () => patch(cid, mid, b => b.map(x => x.t === 'tool' && x.status === 'run' ? { ...x, status: 'done' as const, out: '7 resultados' } : x.t === 'todos' ? { ...x, items: x.items.map((i, k) => k === 0 ? { ...i, done: true } : i) } : x)))
    if (c.perm === 'Manual' || c.kind === 'duet') add(500, () => patch(cid, mid, b => [...b, { t: 'perm', tool: 'write_file', arg: 'resumen.md' }]))
    add(c.perm === 'Manual' || c.kind === 'duet' ? 1800 : 400, () => patch(cid, mid, b => b.map(x => x.t === 'perm' && !x.state ? { ...x, state: 'allowed' as const } : x.t === 'todos' ? { ...x, items: x.items.map(i => ({ ...i, done: true })) } : x)))
  }
  const art = /artefacto|contador|html/i.test(text) && c.kind === 'chat'
  const reply = art ? 'Aquí tienes un contador interactivo.' : REPLIES[Math.floor(Math.random() * REPLIES.length)]
  add(500, () => patch(cid, mid, b => [...b.map(x => x.t === 'thinking' ? { ...x, done: true } : x), { t: 'text', text: '' }]))
  reply.split(/(?<=\s)/).forEach(w => add(26, () => patch(cid, mid, b => { const n = [...b]; const l = n[n.length - 1]; if (l.t === 'text') n[n.length - 1] = { ...l, text: l.text + w }; return n })))
  if (art) add(150, () => patch(cid, mid, b => [...b, { t: 'artifact', id: 'a3', title: 'Contador interactivo' }]))
  add(150, () => { set(s => ({ running: { ...s.running, [cid]: false } })); if (getState().prefs.notif && document.hidden) (window as any).desktop?.notify('Claude', 'Respuesta lista') })
  timers[cid] = steps.map(([ms, fn]) => window.setTimeout(fn, ms))
}
