import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, nativeImage } from 'electron'
import { openDatabase } from '../electron/database'
import { repositories } from '../electron/repositories'
import { persistenceRequest } from '../electron/persistence-ipc'
import { avatarThumbnail, profileAvatarRequest } from '../electron/profile-avatar'
import { profileGreeting, profileInitials, profileName } from '../src/profile-contract'
import { applyLevel, defaultTimeline, withRow } from '../src/timeline'

async function main() {
  const profile = await mkdtemp(path.join(tmpdir(), 'cas-profile-test-'))
  app.setPath('userData', profile)
  app.disableHardwareAcceleration()
  app.on('window-all-closed', () => {})
  await app.whenReady()
  let db = openDatabase(profile)
  let repo = repositories(db)
  let window: BrowserWindow | undefined
  try {
    assert.equal(profileName({}), '')
    assert.equal(profileName({ fullName: ' Ana María ', callMe: ' ' }), 'Ana María')
    assert.equal(profileInitials('Ana María'), 'AM')
    assert.equal(profileGreeting({}, 'chat', 8), '¿En qué puedo ayudarte?')
    assert.equal(profileGreeting({ callMe: 'Ana', greet: true }, 'chat', 8), 'Buenos días, Ana')
    assert.equal(profileGreeting({ callMe: 'Ana', greet: false }, 'code'), '¿En qué puedo ayudarte?')
    const raw = Buffer.alloc(80 * 40 * 4, 255)
    const image = nativeImage.createFromBitmap(raw, { width: 80, height: 40 })
    const png = path.join(profile, 'photo.png'), jpg = path.join(profile, 'photo.jpg'), bad = path.join(profile, 'fake.png')
    await writeFile(png, image.toPNG())
    await writeFile(jpg, nativeImage.createFromBitmap(Buffer.alloc(80 * 40 * 4, 128), { width: 80, height: 40 }).toJPEG(85))
    await writeFile(bad, 'not an image')
    const original = await readFile(png)
    const thumbnail = await avatarThumbnail(png)
    assert.equal(nativeImage.createFromDataURL(thumbnail).getSize().width, 256)
    assert.equal(nativeImage.createFromDataURL(thumbnail).getSize().height, 256)
    assert.match(await avatarThumbnail(jpg), /^data:image\/png;base64,/)
    await assert.rejects(avatarThumbnail(bad))
    const tooLarge = Buffer.from(original)
    tooLarge.writeUInt32BE(9000, 16)
    const oversized = path.join(profile, 'oversized.png')
    await writeFile(oversized, tooLarge)
    await assert.rejects(avatarThumbnail(oversized))
    const active = () => true
    let chosen: string | null = png
    const pick = async () => chosen
    assert('error' in await profileAvatarRequest(repo, { action: 'pick', path: png }, pick, active))
    assert('cancelled' in await profileAvatarRequest(repo, { action: 'pick' }, pick, () => false))
    assert.equal(repo.ui().profileAvatar, undefined)
    const first = await profileAvatarRequest(repo, { action: 'pick' }, pick, active)
    assert.deepEqual(first, { avatar: thumbnail })
    chosen = bad
    assert('error' in await profileAvatarRequest(repo, { action: 'pick' }, pick, active))
    chosen = null
    assert('cancelled' in await profileAvatarRequest(repo, { action: 'pick' }, pick, active))
    assert.equal(repo.ui().profileAvatar, thumbnail)
    persistenceRequest(repo, { action: 'save', changes: { profileAvatar: 'data:image/png;base64,forged', prefs: { fullName: 'Ana María', callMe: 'Ana', greet: true, work: 'Diseño' } } })
    assert.equal(repo.ui().profileAvatar, thumbnail)
    chosen = jpg
    assert('avatar' in await profileAvatarRequest(repo, { action: 'pick' }, pick, active))
    assert.match(String(repo.ui().profileAvatar), /^data:image\/png;base64,/)
    assert.notEqual(repo.ui().profileAvatar, thumbnail)
    chosen = png
    assert.deepEqual(await profileAvatarRequest(repo, { action: 'pick' }, pick, active), { avatar: thumbnail })
    db.close(); db = openDatabase(profile); repo = repositories(db)
    assert.equal(repo.ui().profileAvatar, thumbnail)
    assert.equal((repo.ui().prefs as Record<string, unknown>).callMe, 'Ana')
    // E5.1.4: Cronología is stored in SQLite, validated on the way in and survives a restart.
    assert.equal((repo.ui().prefs as Record<string, unknown>).timeline, undefined, 'Sin valor guardado se usa el inicial')
    const custom = withRow(applyLevel(defaultTimeline(), 3), 'shell', { g: false })
    persistenceRequest(repo, { action: 'save', changes: { prefs: { timeline: { ...custom, extra: 'x', rows: { ...custom.rows, edits: { v: 'no', g: false, c: true } } } } } })
    db.close(); db = openDatabase(profile); repo = repositories(db)
    assert.deepEqual((repo.ui().prefs as Record<string, unknown>).timeline, { ...custom, rows: { ...custom.rows, edits: { v: true, g: false, c: true } } })
    assert.deepEqual(await profileAvatarRequest(repo, { action: 'remove' }, pick, active), { avatar: null })
    assert.deepEqual(await readFile(png), original)
    persistenceRequest(repo, { action: 'save', changes: { prefs: { fullName: '', callMe: '', greet: true, work: 'Seleccionar' } } })
    chosen = png
    ipcMain.handle('persistence:request', (_event, input) => persistenceRequest(repo, input))
    ipcMain.handle('profile:avatar', (_event, input) => profileAvatarRequest(repo, input, pick, active))
    ipcMain.handle('theme:set', () => false)
    ipcMain.handle('win:zoom', () => {})
    ipcMain.handle('catalog:request', () => ({ catalog: { models: [], providers: [] } }))
    window = new BrowserWindow({ width: 1280, height: 800, show: false, webPreferences: { preload: path.resolve('dist-electron/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } })
    await window.loadFile(path.resolve('dist/index.html'))
    const result = await window.webContents.executeJavaScript(`(async () => {
      const wait = async (check) => { for (let i=0;i<150;i++){ const value=check(); if(value)return value; await new Promise(r=>setTimeout(r,20)) } throw new Error('UI timeout') }
      const click = async (selector) => { (await wait(()=>document.querySelector(selector))).click(); await new Promise(r=>setTimeout(r,35)) }
      const initial = await wait(()=>document.querySelector('.user')?.textContent.includes('Usuario'))
      const greeting = document.querySelector('.greet').textContent
      await click('.user');
      const menu = document.querySelector('.menu').textContent
      ;[...document.querySelectorAll('.menu button')].find(b=>b.textContent.includes('Configuración')).click()
      const field = await wait(()=>document.querySelector('[aria-label="Nombre preferido"]'))
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Ana')
      field.dispatchEvent(new Event('input',{bubbles:true}))
      await wait(()=>document.querySelector('.user').textContent.includes('Ana'))
      await click('[aria-label="Editar foto de perfil"]')
      await wait(()=>document.querySelector('.user .av img'))
      const inSettings = !!document.querySelector('[aria-label="Editar foto de perfil"] img')
      await click('[aria-label="Editar foto de perfil"]')
      ;(await wait(()=>[...document.querySelectorAll('.menu button')].find(b=>b.textContent.includes('Quitar foto')))).click()
      await wait(()=>!document.querySelector('.user .av img'))
      return { initial, greeting, menu, inSettings, updated: document.querySelector('.user').textContent, greet: document.querySelector('.greet').textContent }
    })()`)
    assert.equal(result.initial, true)
    assert.match(result.greeting, /¿En qué puedo ayudarte\?/)
    assert.doesNotMatch(result.menu, /@|Mejorar plan|Cerrar sesión|93%/)
    assert(result.inSettings)
    assert.match(result.updated, /Ana/)
    assert.match(result.greet, /Ana/)
    assert.equal(repo.ui().profileAvatar, null)
    assert.equal((repo.ui().prefs as Record<string, unknown>).callMe, 'Ana')
    console.log('Perfil local: persistencia SQLite, validación de imágenes, IPC, avatar, identidad y saludo en Electron OK.')
  } finally {
    window?.destroy(); db.close()
    await rm(profile, { recursive: true, force: true }).catch(error => {
      if (error.code !== 'EBUSY' && error.code !== 'EPERM') throw error
      console.log('El perfil temporal de Electron se liberará al salir: ' + profile)
    })
  }
}
main().then(() => app.exit(0), error => { console.error(error); app.exit(1) })
