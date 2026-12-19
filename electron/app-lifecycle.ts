import type { BrowserWindow, MenuItemConstructorOptions, MessageBoxOptions, NotificationConstructorOptions } from 'electron'
import type { AgentKind } from '../src/chat-contract'

export type ExitKind = 'quit' | 'restart'
type TrayHandle = { setToolTip(text: string): void; setContextMenu(menu: unknown): void; on(event: 'click', listener: () => void): unknown; destroy(): void }
type NoticeHandle = { on(event: 'click' | 'failed', listener: (...args: unknown[]) => void): unknown; show(): void; close(): void }

export interface LifecycleDeps {
  window: () => BrowserWindow | undefined
  /** Read from SQLite on every use, so a change in Settings applies at once. */
  preferences: () => { tray: boolean; notify: boolean; sound: boolean }
  /** A response, a tool or a pending authorization that leaving CAS would interrupt. */
  busy: () => boolean
  createTray: () => TrayHandle
  buildMenu: (template: MenuItemConstructorOptions[]) => unknown
  confirm: (owner: BrowserWindow | undefined, options: MessageBoxOptions) => Promise<number>
  createNotification: (options: NotificationConstructorOptions) => NoticeHandle
  conversationTitle: (id: string) => string | undefined
  openConversation: (id: string, kind: AgentKind) => void
  quit: () => void
  relaunch: () => void
  defaultSize: { width: number; height: number }
}

/** Window, tray and exit behaviour. It never answers an authorization: hiding, showing or closing the window decides nothing. */
export function appLifecycle(deps: LifecycleDeps) {
  let tray: TrayHandle | undefined
  let asking = false
  /** Kept referenced while they can still be clicked. One per conversation, so a newer event replaces the older one. */
  const notices = new Map<string, NoticeHandle>()
  /** Authorizations waiting for an answer, and whether each one was already announced. */
  const pending = new Map<string, { kind: AgentKind; token: string; announced: boolean }>()

  const show = () => {
    const win = deps.window()
    if (!win || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  /** Hidden, minimized or without focus: the user may not be looking at CAS. */
  const away = () => {
    const win = deps.window()
    return !!win && !win.isDestroyed() && (!win.isVisible() || win.isMinimized() || !win.isFocused())
  }
  const notify = (key: string, title: string, body: string, onClick: () => void) => {
    const notice = deps.createNotification({ title, body, silent: !deps.preferences().sound })
    notice.on('click', onClick)
    notice.on('failed', (...args) => console.error('No se pudo mostrar la notificación:', args[1]))
    notices.get(key)?.close()
    notices.set(key, notice)
    notice.show()
  }
  const announce = (id: string, kind: AgentKind, title: string) =>
    notify(id, title, deps.conversationTitle(id)?.slice(0, 200) || (kind === 'code' ? 'Sesión de Code' : 'Conversación de Chat'), () => { show(); deps.openConversation(id, kind) })
  /** Announces the authorizations still waiting, once each. */
  const announcePending = () => {
    if (!deps.preferences().notify) return
    for (const [id, item] of pending) {
      if (item.announced) continue
      item.announced = true
      announce(id, item.kind, 'Autorización requerida')
    }
  }
  const resetPosition = () => {
    const win = deps.window()
    if (!win || win.isDestroyed()) return
    show()
    if (win.isMaximized()) win.unmaximize()
    win.setContentSize(deps.defaultSize.width, deps.defaultSize.height)
    win.center()
  }
  /** Quits or restarts, warning first when something is still running. */
  const exit = async (kind: ExitKind) => {
    if (asking) return
    asking = true
    try {
      if (deps.busy()) {
        const win = deps.window()
        const action = kind === 'quit' ? 'Salir' : 'Reiniciar'
        const choice = await deps.confirm(win && !win.isDestroyed() && win.isVisible() ? win : undefined, {
          type: 'warning', title: 'Chris Agent Studio', message: 'Hay tareas en curso',
          detail: `Si ${kind === 'quit' ? 'salís' : 'reiniciás CAS'} ahora, se interrumpen las ejecuciones activas y las autorizaciones pendientes.`,
          buttons: ['Cancelar', action], defaultId: 0, cancelId: 0, noLink: true,
        })
        if (choice !== 1) return
      }
      if (kind === 'restart') deps.relaunch()
      deps.quit()
    } finally { asking = false }
  }
  const sync = () => {
    if (!deps.preferences().tray) { tray?.destroy(); tray = undefined; return }
    if (tray) return
    tray = deps.createTray()
    tray.setToolTip('Chris Agent Studio')
    tray.setContextMenu(deps.buildMenu([
      { label: 'Mostrar aplicación', click: show },
      { label: 'Restablecer posición de la ventana', click: resetPosition },
      { label: 'Abrir entrada rápida', enabled: false },
      { type: 'separator' },
      { label: 'Reiniciar CAS', click: () => void exit('restart') },
      { label: 'Salir', click: () => void exit('quit') },
    ]))
    tray.on('click', show)
  }

  return {
    sync, show, exit,
    /** The window's close button. */
    close() {
      sync()
      if (tray) { deps.window()?.hide(); announcePending() }
      else void exit('quit')
    },
    /** The window was minimized: an authorization asked while CAS was in front is now out of sight. */
    minimized: announcePending,
    /** A run asks for an authorization, or the one it asked for was settled (no token). */
    approval(id: string, kind: AgentKind, token?: string) {
      if (!token) {
        if (pending.delete(id)) { notices.get(id)?.close(); notices.delete(id) }
        return
      }
      if (pending.get(id)?.token === token) return
      pending.set(id, { kind, token, announced: false })
      if (away()) announcePending()
    },
    /** A Chat or Code request was answered. Only a response or task that ran and was not stopped is announced. */
    finished(request: { action: string; id: string }, reply: { error?: string; cancelled?: boolean }, kind: AgentKind) {
      if (request.action !== 'send' && request.action !== 'retry') return
      if (reply.cancelled || !away() || !deps.preferences().notify) return
      announce(request.id, kind, reply.error ? 'La tarea terminó con un error' : 'Tarea completada')
    },
    /** The button in Settings: an explicit request, so it shows whatever the window is doing. */
    test(title: string) { notify('test', title, '', show) },
    dispose() { tray?.destroy(); tray = undefined; notices.clear(); pending.clear() },
  }
}
