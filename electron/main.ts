import { app, BrowserWindow, ipcMain, nativeTheme, dialog, shell, Notification } from 'electron'
import path from 'node:path'
import fs from 'node:fs'

// Mínimo medido en la referencia: cliente 598x393 lógicos.
const MIN_W = 598, MIN_H = 393
interface WinState { x?: number; y?: number; width: number; height: number; maximized: boolean }
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json')
function loadState(): WinState {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) } catch { return { width: 1280, height: 800, maximized: false } }
}
let win: BrowserWindow | null = null
const symbol = () => (nativeTheme.shouldUseDarkColors ? '#e8e8e8' : '#1f1f1f')
const bg = () => (nativeTheme.shouldUseDarkColors ? '#191919' : '#fdfdfd')

function create() {
  const st = loadState()
  win = new BrowserWindow({
    icon: path.join(__dirname, '../build/icon.ico'),
    x: st.x, y: st.y, width: st.width, height: st.height, minWidth: MIN_W, minHeight: MIN_H, useContentSize: true,
    title: 'Chris Agent Studio', backgroundColor: bg(), titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: symbol(), height: 44 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  })
  win.setMenuBarVisibility(false)
  if (st.maximized) win.maximize()
  let t: NodeJS.Timeout | undefined
  const save = (now = false) => {
    clearTimeout(t)
    const run = () => { if (!win || win.isDestroyed()) return; try { fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })) } catch (e) { console.error('window-state', e) } }
    now ? run() : (t = setTimeout(run, 300))
  }
  win.on('close', () => save(true))
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(ev as any, () => save())
  win.on('maximize', () => win?.webContents.send('win:maximized', true))
  win.on('unmaximize', () => win?.webContents.send('win:maximized', false))
  const dev = process.env.VITE_DEV_SERVER_URL
  if (dev) win.loadURL(dev); else win.loadFile(path.join(__dirname, '../dist/index.html'))
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' } })
}
ipcMain.handle('theme:set', (_e, t: 'light' | 'dark' | 'system') => {
  nativeTheme.themeSource = t
  win?.setTitleBarOverlay?.({ color: '#00000000', symbolColor: symbol(), height: 44 }); win?.setBackgroundColor(bg())
  return nativeTheme.shouldUseDarkColors
})
ipcMain.handle('dialog:folder', async () => { const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] }); return r.canceled ? null : r.filePaths[0] })
ipcMain.handle('notify', (_e, title: string, body: string) => { new Notification({ title, body }).show() })
ipcMain.handle('win:zoom', (_e, f: number) => { win?.webContents.setZoomFactor(f) })
app.setAppUserModelId('com.chris.agentstudio')
app.whenReady().then(create)
app.on('window-all-closed', () => app.quit())
