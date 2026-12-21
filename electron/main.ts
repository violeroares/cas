import { app, BrowserWindow, ipcMain, Menu, nativeTheme, dialog, shell, Notification, Tray } from 'electron'
import os from 'node:os'
import path from 'node:path'
import { sessionFolders } from './session-folders'
import { appLifecycle } from './app-lifecycle'
import { APP_ID, DEVELOPMENT_WINDOW_ID, registerWindowsIdentity } from './windows-identity'
import type { IpcMainInvokeEvent } from 'electron'
import { openDatabase } from './database'
import { sqliteGrantStore } from './execution-grants'
import { repositories } from './repositories'
import { importBrowser, importFiles } from './legacy-import'
import { persistenceRequest } from './persistence-ipc'
import { profileAvatarRequest } from './profile-avatar'
import { pathToFileURL } from 'node:url'
import { cancelCatalogLogin, createCatalog } from './catalog'
import { chatService } from './chat'
import { openExternalTerminal } from './external-terminal'
import { worktreeController } from './worktree-ipc'
import { worktreeService } from './worktree-service'
import { worktreeSessions } from './worktree-session'
import { validChatRequest } from './chat-ipc'
import { validCatalogRequest } from './catalog-ipc'
import { saveAttachmentCopy, validAttachmentCopy } from './attachment-copy'
import { environmentRequest } from './environment-ipc'
import { localFolders } from './local-folders'
import { workspaces } from './workspaces'
import { folderConfirmation } from './folder-confirmation'
import { localExecutionService } from './local-execution'
import { worktreeLifecycle } from './worktree-lifecycle'
import { sessionClosing } from './session-close'
import { worktreeLinks } from './worktree-links'
import { encryptedCredentials } from './credentials'
import { executionProtection } from './execution-protection'
import { gitService } from './git-service'
import { gitWatcher } from './git-watch'
import { gitController } from './git-ipc'
const __dirname = import.meta.dirname
const appPage = path.join(__dirname, '../dist/index.html')
const devPage = !app.isPackaged ? process.env.VITE_DEV_SERVER_URL : undefined
const trustedUrl = new URL(devPage ?? pathToFileURL(appPage).href).href
let catalog: ReturnType<typeof createCatalog> | undefined
let chat: ReturnType<typeof chatService> | undefined
let code: ReturnType<typeof chatService> | undefined

// Mínimo medido en la referencia: cliente 598x393 lógicos.
const MIN_W = 598, MIN_H = 393
let database: ReturnType<typeof openDatabase> | undefined
let repo: ReturnType<typeof repositories> | undefined
let folders: ReturnType<typeof localFolders> | undefined
let spaces: ReturnType<typeof workspaces> | undefined
let starting = true
let rendererReady = false
let closing = false
let savingAttachment = false
let pickingAvatar = false
let tokenSequence = 0
let win: BrowserWindow | null = null
const trustConfirmation = folderConfirmation()
const profilePath = path.join(app.getPath('appData'), 'Chris Agent Studio CAS')
let credentialStore: ReturnType<typeof encryptedCredentials> | undefined
const getCredentials = () => {
  if (!credentialStore) {
    const store = encryptedCredentials(path.join(profilePath, 'pi-cas-v1', 'credentials.bin'))
    credentialStore = store
    void store.list().catch(() => { if (credentialStore === store) credentialStore = undefined })
  }
  return credentialStore
}
const protection = executionProtection(profilePath, getCredentials, path.join(os.homedir(), '.cas'))
let worktreeStore: ReturnType<typeof worktreeLinks> | undefined
/** The directories of Code sessions that start without a folder. Created once the database is open. */
let sessionDirs: ReturnType<typeof sessionFolders> | undefined
const processes = localExecutionService(protection, { worktrees: () => worktreeStore, grantStore: () => database && sqliteGrantStore(database) })
const worktreeOperations = worktreeService(protection, () => worktreeStore)
const lifecycleOfWorktrees = worktreeLifecycle({ links: () => worktreeStore, service: () => worktreeOperations,
  busy: directory => processes.busy(directory), released: directory => processes.grants.revokeWithin(directory) })
const worktreeSession = worktreeSessions({ spaces: () => spaces, links: () => worktreeStore, service: () => worktreeOperations,
  claim: (conversationId, repoKey, baseRef) => lifecycleOfWorktrees.claim(conversationId, repoKey, baseRef),
  explorer: directory => shell.openPath(directory), terminal: directory => openExternalTerminal(directory) })
const closingOfSessions = sessionClosing({ lifecycle: lifecycleOfWorktrees, links: () => worktreeStore, code: () => codeService(repo!), closeProcesses: id => processes.closeSession(id), folder: () => sessionDirs })
const worktreeIpc = worktreeController(() => worktreeSession, () => repo && spaces ? closingOfSessions : undefined)
const git = gitService(protection)
const gitChanges = gitWatcher(() => {
  if (!closing && win && !win.isDestroyed() && !win.webContents.isDestroyed()) { try { win.webContents.send('git:changed') } catch { /* Renderer no longer available. */ } }
})
let gitIpc: ReturnType<typeof gitController> | undefined
let folderSelectionGeneration = 0
function cancelFolderSelection() {
  folderSelectionGeneration++
  trustConfirmation.cancel()
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    try { win.webContents.send('environment:trust-cancelled') } catch { /* Renderer no longer available. */ }
  }
}
function notifyFolderTrustChanged() {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    try { win.webContents.send('environment:trust-changed') } catch { /* Renderer no longer available. */ }
  }
}
const symbol = () => (nativeTheme.shouldUseDarkColors ? '#e8e8e8' : '#1f1f1f')
const bg = () => (nativeTheme.shouldUseDarkColors ? '#191919' : '#fdfdfd')

function create() {
  const st = repo?.window() ?? { width: 1280, height: 800, maximized: false }
  win = new BrowserWindow({
    icon: path.join(__dirname, '../build/icon.ico'),
    x: st.x, y: st.y, width: st.width, height: st.height, minWidth: MIN_W, minHeight: MIN_H, useContentSize: true,
    title: 'Chris Agent Studio', backgroundColor: bg(), titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: symbol(), height: 44 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  win.setMenuBarVisibility(false)
  if (process.platform === 'win32' && !app.isPackaged) win.setAppDetails({ appId: DEVELOPMENT_WINDOW_ID })
  if (st.maximized) win.maximize()
  let t: NodeJS.Timeout | undefined
  const save = (now = false) => {
    clearTimeout(t)
    const run = () => { if (!win || win.isDestroyed()) return; try { repo?.setWindow({ ...win.getNormalBounds(), maximized: win.isMaximized() }) } catch { console.error('No se pudo guardar el estado de ventana.') } }
    now ? run() : (t = setTimeout(run, 300))
  }
  win.on('close', event => {
    save(true)
    if (closed) return
    event.preventDefault()
    if (!closing) lifecycle.close()
  })
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(ev as any, () => save())
  win.on('minimize', () => lifecycle.minimized())
  win.on('maximize', () => win?.webContents.send('win:maximized', true))
  win.on('unmaximize', () => win?.webContents.send('win:maximized', false))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.on('closed', () => { cancelFolderSelection(); cancelCatalogLogin() })
  win.webContents.on('render-process-gone', () => { cancelFolderSelection(); void chat?.stop(); void code?.stop() })
  win.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) { cancelFolderSelection(); void chat?.stop(); void code?.stop() }
  })
  if (devPage) void win.loadURL(devPage)
  else void win.loadFile(appPage)
}
ipcMain.handle('theme:set', (event, t: unknown) => {
  if (!trusted(event) || (t !== 'light' && t !== 'dark' && t !== 'system')) return nativeTheme.shouldUseDarkColors
  nativeTheme.themeSource = t
  win?.setTitleBarOverlay?.({ color: '#00000000', symbolColor: symbol(), height: 44 }); win?.setBackgroundColor(bg())
  return nativeTheme.shouldUseDarkColors
})
function folderDialogs(owner: BrowserWindow) {
  const generation = folderSelectionGeneration
  const active = () => !closing && !owner.isDestroyed() && owner === win && generation === folderSelectionGeneration
  return {
    active,
    pick: async () => {
      const result = await dialog.showOpenDialog(owner, { properties: ['openDirectory'] })
      return result.canceled || !active() ? null : result.filePaths[0] ?? null
    },
    confirmChat: async (canonical: string) => {
      if (!active()) return false
      const accepted = await trustConfirmation.requestChat(canonical, challenge => owner.webContents.send('environment:trust-challenge', challenge))
      return active() ? accepted : false
    },
    confirm: async (canonical: string) => {
      if (!active()) return false
      const accepted = await trustConfirmation.request(canonical, challenge => owner.webContents.send('environment:trust-challenge', challenge))
      return accepted && active()
    },
  }
}
ipcMain.handle('environment:trust-decision', (event, value: unknown) =>
  !closing && trusted(event) && trustConfirmation.respond(value))
ipcMain.handle('dialog:folder', async event => {
  if (closing || !trusted(event) || !win || !folders) return null
  const actions = folderDialogs(win)
  const result = await folders.select(actions.pick, actions.confirm, actions.active)
  if ('error' in result && !closing && win && !win.isDestroyed()) await dialog.showMessageBox(win, { type: 'warning', message: result.error })
  return 'folder' in result ? result.folder.path : null
})
ipcMain.handle('attachment:save', async (event, value: unknown) => {
  if (closing || savingAttachment || !trusted(event) || !win || !validAttachmentCopy(value)) return 'error'
  savingAttachment = true
  try { return await saveAttachmentCopy(win, value, app.getPath('downloads')) }
  finally { savingAttachment = false }
})
ipcMain.handle('notify', (event, title: unknown, body: unknown) => {
  if (trusted(event) && typeof title === 'string' && title.length <= 200 && typeof body === 'string' && body.length <= 2000) lifecycle.test(body)
})
ipcMain.handle('win:zoom', (event, factor: unknown) => {
  if (trusted(event) && typeof factor === 'number' && factor >= .5 && factor <= 3) win?.webContents.setZoomFactor(factor)
})
app.setAppUserModelId(APP_ID)
function trusted(event: IpcMainInvokeEvent) {
  return event.sender === win?.webContents && event.senderFrame === event.sender.mainFrame &&
    event.senderFrame?.url.split('#')[0] === trustedUrl
}
const lifecycle = appLifecycle({
  window: () => win ?? undefined,
  preferences: () => repo?.desktopPreferences() ?? { tray: true, notify: true, sound: true },
  busy: () => Boolean(chat?.busy() || code?.busy()),
  createTray: () => new Tray(path.join(__dirname, '../build/icon.ico')),
  buildMenu: template => Menu.buildFromTemplate(template),
  confirm: async (owner, options) => (owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options)).response,
  createNotification: options => new Notification(options),
  conversationTitle: id => ((repo?.ui() as Record<string, unknown> | undefined)?.convs as Array<{ id: string; title: string }> | undefined)?.find(item => item.id === id)?.title,
  openConversation: (id, kind) => { if (win && !win.isDestroyed()) win.webContents.send('app:open-conversation', id, kind) },
  quit: () => app.quit(),
  relaunch: () => app.relaunch(),
  defaultSize: { width: 1280, height: 800 },
})
ipcMain.handle('persistence:request', (event, input: unknown) => {
  if (!trusted(event) || !repo) return { error: 'Solicitud de persistencia inválida.' }
  const result = persistenceRequest(repo, input)
  if (!closing) lifecycle.sync()
  return result
})
ipcMain.handle('profile:avatar', async (event, input: unknown) => {
  if (closing || pickingAvatar || !trusted(event) || !repo || !win) return { error: 'Solicitud de foto inválida.' }
  const owner = win
  const generation = folderSelectionGeneration
  const active = () => !closing && generation === folderSelectionGeneration && owner === win && !owner.isDestroyed() && trusted(event)
  pickingAvatar = true
  try {
    return await profileAvatarRequest(repo, input, async () => {
      const selected = await dialog.showOpenDialog(owner, { properties: ['openFile'], filters: [{ name: 'PNG, JPEG', extensions: ['png', 'jpg', 'jpeg'] }] })
      return selected.canceled ? null : selected.filePaths[0] ?? null
    }, active)
  } finally { pickingAvatar = false }
})
ipcMain.handle('git:request', (event, value: unknown) => {
  if (closing || !trusted(event) || !spaces) return { error: 'Solicitud de Git inválida.' }
  gitIpc ??= gitController(spaces, git, gitChanges, () => worktreeStore)
  return gitIpc.request(value)
})
ipcMain.handle('worktree:request', (event, value: unknown) => {
  if (closing || !trusted(event)) return { error: 'Solicitud de worktree inválida.' }
  return worktreeIpc.request(value)
})
ipcMain.handle('environment:request', (event, value: unknown) => {
  if (closing || !trusted(event) || !repo || !folders || !win) return { error: 'Solicitud de entorno inválida.' }
  return environmentRequest(value, folders, folderDialogs(win), spaces, processes.grants, sessionDirs)
})
function getCatalog(repositories: NonNullable<typeof repo>) {
  catalog ??= createCatalog(reply => {
    if (win && !win.isDestroyed()) win.webContents.send('catalog:update', reply)
  }, repositories, getCredentials()).catch(error => { catalog = undefined; throw error })
  return catalog
}
ipcMain.handle('catalog:request', async (event, value: unknown) => {
  if (closing || !trusted(event) || !repo || !validCatalogRequest(value)) return { error: 'Solicitud de catálogo inválida.' }
  try {
    return await (await getCatalog(repo)).request(value)
  } catch {
    return { error: 'No se pudo completar la operación de Pi. Revisá la configuración y volvé a intentar.' }
  }
})
ipcMain.handle('chat:request', async (event, value: unknown) => {
  if (closing || !trusted(event) || !repo || !validChatRequest(value)) return { error: 'Solicitud de Chat inválida.' }
  const repositories = repo
  chat ??= chatService(app.getPath('userData'), repositories, async (id, effort, signal) =>
    (await getCatalog(repositories)).chatModel(id, effort, signal), delta => {
      if (win && !win.isDestroyed()) win.webContents.send('chat:delta', delta)
      if (delta.kind === 'approval') lifecycle.approval(delta.id, 'chat', delta.approval?.token)
    }, { prepare: (id, folderIds) => processes.prepare(spaces!, id, { environmentId: 'local', mode: 'local-trusted', folderIds }, true), closeSession: processes.closeSession, secrets: () => protection.secrets() })
  try {
    const reply = await chat.request(value)
    if (!closing) lifecycle.finished(value, reply, 'chat')
    return reply
  }
  catch { return { error: 'No se pudo completar la operación de Chat.' } }
})
ipcMain.handle('code:request', async (event, value: unknown) => {
  if (closing || !trusted(event) || !repo || !spaces || !validChatRequest(value, 'code')) return { error: 'Solicitud de Code inválida.' }
  try {
    const reply = await codeService(repo).request(value)
    if (!closing) lifecycle.finished(value, reply, 'code')
    return reply
  }
  catch { return { error: 'No se pudo completar la operación de Code.' } }
})
/** The Code service, built on first use: a Code request, or closing a session, which deletes its history. */
function codeService(repositories: NonNullable<typeof repo>) {
  return code ??= chatService(app.getPath('userData'), repositories, async (id, effort, signal) =>
    (await getCatalog(repositories)).chatModel(id, effort, signal), delta => {
      if (win && !win.isDestroyed()) win.webContents.send('chat:delta', delta)
      if (delta.kind === 'approval') lifecycle.approval(delta.id, 'code', delta.approval?.token)
    }, { sessionFolder: async id => (await sessionDirs!.ensure(id)).folderId, prepare: (id, folderIds, workspaceId) => processes.prepare(spaces!, id, { environmentId: 'local', mode: 'local-trusted', ...(workspaceId ? { workspaceId } : { folderIds }) }, false, true), closeSession: processes.closeSession,
      ensureWorktree: input => worktreeSession.ensure({ conversationId: input.conversationId, selection: input.workspaceId ? { workspaceId: input.workspaceId } : { folderIds: input.folderIds },
        baseRef: input.baseRef, hasHistory: input.hasHistory, signal: input.signal }),
      secrets: () => protection.secrets(),
      worktree: {
        recover: id => lifecycleOfWorktrees.recover(id),
        notice: id => worktreeStore?.checkout(id)?.notice,
        noticed: id => worktreeStore?.saveCheckout(id, { notice: null }),
        moved: id => {
          const paths = worktreeStore?.checkout(id)?.paths, binding = worktreeStore?.bindings(id)[0]
          const to = binding && worktreeStore?.get(binding.worktreeId)?.path
          return paths?.length && to ? { from: paths.filter(item => item !== to), to } : undefined
        },
      } }, 'code')
}
let closed = false
app.setPath('userData', profilePath)
if (!app.requestSingleInstanceLock()) app.quit()
else void app.whenReady().then(async () => {
  const profile = app.getPath('userData')
  database = openDatabase(profile)
  worktreeStore = worktreeLinks(database)
  repo = repositories(database)
  folders = localFolders(database, cancelFolderSelection, notifyFolderTrustChanged, id => { processes.revokeFolder(id); chat?.revokeFolder(id); code?.revokeFolder(id) })
  spaces = workspaces(database, folders, id => { processes.invalidateWorkspace(id); code?.invalidateWorkspace(id) })
  sessionDirs = sessionFolders(database, folders, { home: () => os.homedir(), trash: target => shell.trashItem(target) })
  await importFiles(profile, repo)
  await importBrowser(repo, pathToFileURL(appPage).href, devPage)
  // Before any notification. CAS still works if Windows refuses; only the header would show Electron's name.
  if (process.platform === 'win32') await registerWindowsIdentity(path.join(__dirname, '../build/icon.png'), profile).catch(() => console.error('No se pudo registrar la identidad de CAS en Windows.'))
  // The window takes the configured theme from its first frame, not the one of Windows until the interface loads.
  const theme = repo.theme()
  if (theme) nativeTheme.themeSource = theme
  starting = false
  create()
  lifecycle.sync()
  // Opening CAS again (its shortcut) brings the running window back.
  app.on('second-instance', () => lifecycle.show())
}).catch(() => {
  dialog.showErrorBox('Chris Agent Studio', 'No se pudo abrir o migrar la configuración. Los datos originales se conservaron. Volvé a iniciar CAS para reintentar.')
  app.quit()
})
ipcMain.on('persistence:ready', event => { if (trusted(event)) rendererReady = true })
function drainRenderer() {
  if (!rendererReady || !win || win.isDestroyed() || win.webContents.isDestroyed()) return Promise.resolve()
  const target = win.webContents
  const token = ++tokenSequence
  return new Promise<void>((resolve, reject) => {
    const done = (success: boolean) => {
      clearTimeout(timeout)
      ipcMain.removeListener('persistence:flushed', receive)
      if (success) resolve()
      else reject(new Error('Renderer flush failed'))
    }
    const timeout = setTimeout(() => done(false), 5000)
    const receive = (event: IpcMainInvokeEvent, replyToken: number, success: unknown) => {
      if (replyToken === token && trusted(event)) done(success === true)
    }
    ipcMain.on('persistence:flushed', receive)
    try { target.send('persistence:flush', token) } catch { done(false) }
  })
}

app.on('before-quit', event => {
  if (closed) return
  event.preventDefault()
  if (closing) return
  closing = true
  gitChanges.stop(); git.close()
  cancelFolderSelection()
  void cancelCatalogLogin()
  void Promise.all([drainRenderer(), processes.shutdown()]).then(async () => {
    await Promise.all([chat?.stop(), code?.stop()])
    const service = await catalog?.catch(() => undefined)
    await service?.close().catch(() => {})
    closed = true
    win?.close()
    repo = undefined
    database?.close()
    app.quit()
  }).catch(() => {
    closing = false
    lifecycle.show()
    dialog.showErrorBox('Chris Agent Studio', 'No se pudo completar el guardado. Volvé a intentar cerrar CAS.')
  })
})
app.on('will-quit', () => lifecycle.dispose())
app.on('window-all-closed', () => { if (!starting && !closing) app.quit() })
