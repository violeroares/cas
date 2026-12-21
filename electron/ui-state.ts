import { mkProject, SEED_CONVS, SEED_PROJECTS } from '../src/data'
import { modelIdentity, record } from '../src/persistence-contract'
import { timelineOf } from '../src/timeline'

const themes = ['light', 'dark', 'system']
const boolPrefs = ['vshort', 'virtual', 'scrollSend', 'hotkeys', 'memory', 'trainData', 'location', 'webSearch', 'artifacts',
  'thinking', 'notif', 'sound', 'greet', 'startup', 'tray', 'quick', 'autoUpdate', 'keepAwake', 'remote', 'autoArchive',
  'hooks', 'actOpen', 'actRemote', 'designBanner', 'showTips']
const textPrefs = ['uiFont', 'respFont', 'width', 'zoom', 'motion', 'contrast', 'toasts', 'branchPrefix', 'instr']
const tabs = ['changes', 'browser', 'files', 'terminal', 'tasks', 'doc', 'sheet', 'slides', 'data', 'design', 'board', 'sidechat']
const text = (value: unknown, max = 200000): value is string => typeof value === 'string' && value.length <= max
const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const list = (value: unknown): unknown[] => Array.isArray(value) ? value.slice(0, 10000) : []
const strings = (value: unknown) => list(value).filter(v => text(v, 4096))
const id = (value: unknown): value is string => text(value, 256) && !!value && !['__proto__', 'prototype', 'constructor'].includes(value)
const copyText = (obj: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.flatMap(key => text(obj[key]) ? [[key, obj[key]]] : []))
const copyBool = (obj: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.flatMap(key => typeof obj[key] === 'boolean' ? [[key, obj[key]]] : []))

function conversations(value: unknown) {
  return list(value).flatMap(raw => {
    const c = record(raw)
    if (!id(c.id) || !text(c.title) || !['chat', 'code', 'duet'].includes(String(c.kind))) return []
    const seed = SEED_CONVS.find(example => example.id === c.id)
    const messages = list(c.msgs).flatMap(rawMessage => {
      const m = record(rawMessage)
      if (m.role !== 'user' || !id(m.id)) return []
      const blocks = list(m.blocks).flatMap(rawBlock => {
        const b = record(rawBlock)
        return b.t === 'text' && text(b.text) ? [{ t: 'text', text: b.text }] : []
      })
      if (seed?.msgs.some(previous => previous.role === 'user' && JSON.stringify(previous.blocks) === JSON.stringify(blocks))) return []
      const images = list(m.images).filter(image =>
        text(image, 8_000_000) && /^data:image\/(png|jpeg|webp|gif);base64,[a-z\d+/=]+$/i.test(image))
      // The prototype assumes the first user block is always text.
      return [{ id: m.id, role: 'user', blocks: blocks.length ? blocks : [{ t: 'text', text: '' }], images }]
    })
    if (seed && !messages.length && seed.title === c.title && !modelIdentity(c.model)) return []
    return [{
      ...copyText(c, ['id', 'title', 'kind', 'projectId', 'env', 'where', 'branch', 'folder', 'perm']),
      ...((c.kind !== 'chat' || c.runtime === 'pi') && text(c.folderId, 36) &&
        /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(c.folderId) ? { folderId: c.folderId } : {}),
      ...((c.kind !== 'chat' || c.runtime === 'pi') && Array.isArray(c.folderIds) && c.folderIds.length <= 1000 && c.folderIds.every(v => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)) ? { folderIds: [...new Set(c.folderIds)] } : {}),
      ...(c.kind !== 'chat' && text(c.workspaceId, 36) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(c.workspaceId) ? { workspaceId: c.workspaceId } : {}),
      ...copyBool(c, ['pinned', 'archived', 'worktree']),
      ...(c.runtime === 'pi' || c.runtime === 'prototype' ? { runtime: c.runtime } : {}),
      ...(c.runtime === 'pi' && ['provisional', 'generated', 'manual'].includes(String(c.titleSource)) ? { titleSource: c.titleSource } : {}),
      model: modelIdentity(c.model) ? c.model : '', effort: text(c.effort, 100) ? c.effort : '',
      updated: num(c.updated) ? c.updated : 0, msgs: c.runtime === 'pi' ? [] : messages,
    }]
  })
}

function projects(value: unknown) {
  return list(value).flatMap(raw => {
    const p = record(raw)
    if (!id(p.id) || !text(p.name)) return []
    const seed = SEED_PROJECTS.find(example => example.id === p.id)
    const chat = list(p.chat).flatMap(rawMessage => {
      const m = record(rawMessage)
      if (m.role !== 'user' || !id(m.id) || !text(m.text) || seed?.chat.some(item => item.role === 'user' && item.text === m.text)) return []
      return [{ id: m.id, role: 'user' as const, text: m.text }]
    })
    const base = mkProject({ id: p.id, name: p.name, chat: [], threads: [], files: [], artifacts: [] })
    const edits = copyText(p, ['desc', 'instructions', 'goal', 'icon', 'color'])
    const models = record(p.models)
    const env = record(p.env)
    if (seed && !chat.length && seed.name === p.name &&
      Object.entries(edits).every(([key, v]) => v === seed[key as keyof typeof seed]) &&
      !modelIdentity(models.coord) && !modelIdentity(models.threads) && !strings(env.repos).length &&
      !strings(env.folders).some(folder => !seed.env.folders.includes(folder))) return []
    if (seed) for (const key of ['desc', 'instructions', 'goal'] as const) {
      if (edits[key] === seed[key]) delete edits[key]
    }
    const folders = strings(env.folders).filter(folder => !base.env.folders.includes(folder) && !seed?.env.folders.includes(folder))
    return [{
      ...base, ...edits, ...copyBool(p, ['pinned', 'archived', 'autoContinue', 'autoMemory']),
      updated: num(p.updated) ? p.updated : 0, chat,
      env: { ...base.env, folders, repos: strings(env.repos), ...copyText(env, ['cloud']), ...copyBool(env, ['local']), defaultFolder: num(env.defaultFolder) ? env.defaultFolder : 0 },
      models: {
        coord: modelIdentity(models.coord) ? models.coord : '',
        threads: modelIdentity(models.threads) ? models.threads : '',
        ...copyText(models, ['coordEffort', 'effort']),
      },
      notif: { ...base.notif, ...copyBool(record(p.notif), ['done', 'attention']) },
    }]
  })
}

/** The same allowlist is used for IPC and for old renderer snapshots. */
export function cleanUi(input: unknown, importing = false) {
  const source = record(input)
  const clean: Record<string, unknown> = {}
  if (themes.includes(String(source.theme))) clean.theme = source.theme
  if (source.mode === 'chat' || source.mode === 'code') clean.mode = source.mode
  if (typeof source.sidebarPref === 'boolean') clean.sidebarPref = source.sidebarPref
  if (num(source.sidebarW) && source.sidebarW > 0 && source.sidebarW <= 10000) clean.sidebarW = source.sidebarW
  if (Object.hasOwn(source, 'panel')) {
    const p = record(source.panel)
    clean.panel = {
      open: p.open === true, w: num(p.w) && p.w > 0 && p.w <= 10000 ? p.w : 480,
      tabs: strings(p.tabs).filter(tab => tabs.includes(tab)),
      active: tabs.includes(String(p.active)) ? p.active : null,
    }
  }
  if (Object.hasOwn(source, 'collapsed')) clean.collapsed = copyBool(record(source.collapsed), ['recents', 'pinned'])
  const prefs = record(source.prefs)
  if (Object.hasOwn(source, 'prefs')) {
    clean.prefs = {
      ...copyText(prefs, textPrefs), ...copyBool(prefs, boolPrefs),
      ...(prefs.chatDefaultFolderId === null || typeof prefs.chatDefaultFolderId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(prefs.chatDefaultFolderId) ? { chatDefaultFolderId: prefs.chatDefaultFolderId } : {}),
      ...(['Manual', 'Aceptar ediciones', 'Plan', 'Automático'].includes(String(prefs.codePermission)) ? { codePermission: prefs.codePermission } : {}),
      ...(['once', 'always', 'auto'].includes(String(prefs.approvalAction)) ? { approvalAction: prefs.approvalAction } : {}),
      ...(text(prefs.fullName, 120) ? { fullName: prefs.fullName } : {}),
      ...(text(prefs.callMe, 60) ? { callMe: prefs.callMe } : {}),
      ...(Array.isArray(prefs.addedProviders) ? { addedProviders: prefs.addedProviders.filter(id) } : {}),
      ...(Object.hasOwn(prefs, 'modelEfforts') ? { modelEfforts: Object.fromEntries(Object.entries(record(prefs.modelEfforts))
        .filter(([model, effort]) => !!modelIdentity(model) && text(effort, 100))) } : {}),
      ...(num(prefs.ctxLimit) ? { ctxLimit: prefs.ctxLimit } : {}),
      // E5.1.4: read for what it is, so that a damaged value falls back to the default instead of hiding anything.
      ...(Object.hasOwn(prefs, 'timeline') ? { timeline: timelineOf(prefs.timeline) } : {}),
      ...Object.fromEntries(['actHidden', 'actCollapsed'].filter(k => Array.isArray(prefs[k])).map(k => [k, strings(prefs[k])])),
      ...(Array.isArray(prefs.envPins) ? { envPins: [...new Set(strings(prefs.envPins))] } : {}),
      ...(Array.isArray(prefs.envs) ? { envs: list(prefs.envs).flatMap(raw => {
        const env = record(raw)
        const folders = strings(env.folders)
        const folderIds = record(env.folderIds), worktrees = record(env.worktrees)
        return text(env.name, 200) ? [{ ...copyText(env, ['name', 'kind', 'machine', 'host']), folders, repos: strings(env.repos),
          folderIds: Object.fromEntries(folders.flatMap(path => typeof folderIds[path] === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(folderIds[path]) ? [[path, folderIds[path]]] : [])),
          worktrees: Object.fromEntries(folders.flatMap(path => typeof worktrees[path] === 'string' && /^[A-Za-z0-9._/-]{1,120}$/.test(worktrees[path]) ? [[path, worktrees[path]]] : [])) }] : []
      }) } : {}),
    }
  }
  if (Object.hasOwn(source, 'defaults')) {
    const defaults = record(source.defaults)
    const valid = modelIdentity(defaults.model)
    clean.defaults = {
      ...copyText(defaults, ['perm', 'where', 'env', 'folder']),
      ...(text(defaults.folderId, 36) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(defaults.folderId) ? { folderId: defaults.folderId } : {}),
      ...(valid || !importing && defaults.model === '' ? { model: defaults.model, effort: text(defaults.effort, 100) ? defaults.effort : '' } : {}),
    }
  }
  if (Object.hasOwn(source, 'convs')) clean.convs = conversations(source.convs)
  if (Object.hasOwn(source, 'projects')) clean.projects = projects(source.projects)
  if (Object.hasOwn(source, 'drafts')) clean.drafts = Object.fromEntries(Object.entries(record(source.drafts)).filter(([key, value]) => id(key) && text(value)))
  // A user-created schedule is kept as a draft of the prototype, never executed here.
  if (Object.hasOwn(source, 'scheduled')) clean.scheduled = list(source.scheduled).flatMap(raw => {
    const item = record(raw)
    return id(item.id) && !/^sc[123]$/.test(item.id) && text(item.name) && text(item.when) ?
      [{ id: item.id, name: item.name, when: item.when, on: item.on === true }] : []
  })
  return clean
}
