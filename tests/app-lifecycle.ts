// Tray and exit behaviour with a real Electron window and tray. Dialogs and notifications are answered by the test.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, Menu, Tray, type MessageBoxOptions, type MenuItemConstructorOptions } from 'electron'
import { appLifecycle } from '../electron/app-lifecycle'
import { registerWindowsIdentity } from '../electron/windows-identity'

const pause = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms))

void app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 900, height: 600, useContentSize: true })
  await win.loadURL('data:text/html,<title>t</title><body></body>')
  const preferences = { tray: true, notify: true, sound: false }
  const events: string[] = [], asked: MessageBoxOptions[] = [], notices: Array<{ options: Record<string, unknown>; click?: () => void; shown: boolean; closed: boolean }> = []
  const opened: string[] = []
  let busy = false, answer = 0, trays = 0, template: MenuItemConstructorOptions[] = []
  const lifecycle = appLifecycle({
    window: () => win,
    preferences: () => preferences,
    busy: () => busy,
    createTray: () => { trays++; return new Tray(path.resolve('build/icon.ico')) },
    buildMenu: items => { template = items; return Menu.buildFromTemplate(items) },
    confirm: async (_owner, options) => { asked.push(options); return answer },
    createNotification: options => {
      const notice = { options: options as Record<string, unknown>, shown: false, closed: false } as (typeof notices)[number]
      notices.push(notice)
      return { on: (event, listener) => { if (event === 'click') notice.click = () => listener() }, show: () => { notice.shown = true }, close: () => { notice.closed = true } }
    },
    conversationTitle: id => id === 'a' ? 'Arreglar el build' : undefined,
    openConversation: (id, kind) => opened.push(kind + ':' + id),
    quit: () => events.push('quit'),
    relaunch: () => events.push('relaunch'),
    defaultSize: { width: 800, height: 500 },
  })
  const item = (label: string) => template.find(entry => entry.label === label)!
  const click = async (label: string) => { (item(label).click as () => void)(); await pause() }

  lifecycle.sync(); lifecycle.sync()
  assert.equal(trays, 1)
  assert.deepEqual(template.map(entry => entry.type === 'separator' ? '—' : entry.label),
    ['Mostrar aplicación', 'Restablecer posición de la ventana', 'Abrir entrada rápida', '—', 'Reiniciar CAS', 'Salir'])
  assert.equal(item('Abrir entrada rápida').enabled, false)

  // Closing hides the same window; the page keeps running and receives what arrives meanwhile.
  await win.webContents.executeJavaScript(`window.ticks = 0; setInterval(() => window.ticks++, 50)`)
  win.show(); await pause()
  busy = true
  lifecycle.close(); await pause(400)
  assert.equal(win.isVisible(), false)
  assert.equal(win.isDestroyed(), false)
  assert.deepEqual([events.length, asked.length], [0, 0])
  assert(await win.webContents.executeJavaScript('window.ticks') > 0)

  const last = () => notices.at(-1)!
  const said = () => [last().options.title, last().options.body]
  lifecycle.approval('a', 'code', 't1')
  lifecycle.approval('a', 'code', 't1')
  assert.equal(notices.length, 1, 'one notification per authorization')
  assert.deepEqual(said(), ['Autorización requerida', 'Arreglar el build'])
  assert(last().shown && last().options.silent === true)
  assert.equal(last().options.icon, undefined, 'the logo is the one in the header, not a picture in the body')
  last().click!(); await pause()
  assert.equal(win.isVisible(), true)
  assert.deepEqual(opened.splice(0), ['code:a'])
  lifecycle.approval('a', 'code')
  assert(last().closed, 'a settled authorization withdraws its notification')

  // Asked while CAS is in front: nothing until the window goes out of sight.
  win.focus(); await pause()
  if (win.isFocused()) {
    lifecycle.approval('b', 'chat', 't2')
    lifecycle.finished({ action: 'send', id: 'b' }, {}, 'chat')
    assert.equal(notices.length, 1, 'a focused window needs no notification')
  } else lifecycle.approval('b', 'chat', 't2')
  lifecycle.close(); await pause()
  lifecycle.minimized()
  assert.equal(notices.length, 2)
  assert.deepEqual(said(), ['Autorización requerida', 'Conversación de Chat'])
  lifecycle.approval('b', 'chat')

  lifecycle.finished({ action: 'send', id: 'a' }, {}, 'code')
  assert.deepEqual(said(), ['Tarea completada', 'Arreglar el build'])
  last().click!(); await pause()
  assert.deepEqual(opened.splice(0), ['code:a'])
  lifecycle.close(); await pause()
  lifecycle.finished({ action: 'retry', id: 'a' }, { error: 'x' }, 'chat')
  assert.equal(last().options.title, 'La tarea terminó con un error')
  const count = notices.length
  lifecycle.finished({ action: 'send', id: 'a' }, { cancelled: true }, 'chat')
  lifecycle.finished({ action: 'read', id: 'a' }, {}, 'chat')
  preferences.notify = false
  lifecycle.finished({ action: 'send', id: 'a' }, {}, 'chat')
  lifecycle.approval('c', 'chat', 't3')
  assert.equal(notices.length, count, 'stopped or unrelated requests and turned off notifications stay silent')
  lifecycle.approval('c', 'chat')

  // Minimized counts as out of sight.
  preferences.notify = true; preferences.sound = true
  win.show(); win.minimize(); await pause(400)
  lifecycle.finished({ action: 'send', id: 'a' }, {}, 'chat')
  assert.deepEqual([notices.length, last().options.silent], [count + 1, false])
  lifecycle.test('Notificación de prueba')
  assert.deepEqual(said(), ['Notificación de prueba', ''])
  lifecycle.close(); await pause()

  await click('Mostrar aplicación')
  assert.equal(win.isVisible(), true)
  win.setContentSize(700, 450); win.setPosition(0, 0)
  await click('Restablecer posición de la ventana')
  // Display scaling rounds by a pixel or two.
  assert(win.getContentSize().every((value, index) => Math.abs(value - [800, 500][index]!) <= 2))

  // Busy: cancelling keeps everything; confirming quits or restarts.
  await click('Salir')
  assert.deepEqual(asked.at(-1)!.buttons, ['Cancelar', 'Salir'])
  assert.equal(events.length, 0)
  await click('Reiniciar CAS')
  assert.deepEqual(asked.at(-1)!.buttons, ['Cancelar', 'Reiniciar'])
  assert.equal(events.length, 0)
  answer = 1
  await click('Reiniciar CAS')
  assert.deepEqual(events.splice(0), ['relaunch', 'quit'])
  await click('Salir')
  assert.deepEqual(events.splice(0), ['quit'])
  busy = false
  const questions = asked.length
  await click('Salir')
  assert.deepEqual([events.splice(0), asked.length], [['quit'], questions])

  // Setting off: no tray, and the close button exits, warning first when something is running.
  preferences.tray = false
  busy = true; answer = 0
  lifecycle.close(); await pause()
  assert.deepEqual([win.isVisible(), events.length, asked.length], [true, 0, questions + 1])
  answer = 1
  lifecycle.close(); await pause()
  assert.deepEqual(events.splice(0), ['quit'])
  preferences.tray = true
  lifecycle.sync()
  assert.equal(trays, 2)

  lifecycle.dispose()

  // Windows identity: the real registry is left alone, the commands are only recorded.
  const profile = await mkdtemp(path.join(os.tmpdir(), 'cas-identity-test-'))
  const commands: string[][] = []
  await registerWindowsIdentity(path.resolve('build/icon.png'), profile, async args => { commands.push(args) })
  const logo = path.join(profile, 'notification-logo.png')
  assert.deepEqual(await readFile(logo), await readFile('build/icon.png'))
  const key = 'HKCU\\Software\\Classes\\AppUserModelId\\com.chris.agentstudio'
  assert.deepEqual(commands, [['add', key, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'Chris Agent Studio', '/f'], ['add', key, '/v', 'IconUri', '/t', 'REG_SZ', '/d', logo, '/f']])
  await rm(profile, { recursive: true, force: true })
  win.destroy()
  console.log('Bandeja: menú, ocultar, mostrar, restablecer, avisos, notificación y ajuste desactivado OK')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
