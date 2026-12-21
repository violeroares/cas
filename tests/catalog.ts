import assert from 'node:assert/strict'
import { cleanUi } from '../electron/ui-state'
import { createServer } from 'node:http'
import { mkdtemp, readFile, mkdir, writeFile, rm } from 'node:fs/promises'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDatabase } from '../electron/database'
import { repositories } from '../electron/repositories'
import { importBrowser, importFiles, visitOrigin } from '../electron/legacy-import'
import { persistenceRequest } from '../electron/persistence-ipc'
import { SEED_CONVS, SEED_PROJECTS } from '../src/data'
import { app, BrowserWindow, ipcMain } from 'electron'
import { validCatalogRequest } from '../electron/catalog-ipc'
import { createCatalog } from '../electron/catalog'
import { encryptedCredentials } from '../electron/credentials'
import { executionProtection, redactText } from '../electron/execution-protection'
import type { CatalogReply } from '../src/catalog-contract'

async function main() {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'cas-catalog-test-'))
  app.setPath('userData', profile)
  app.on('window-all-closed', () => {})
  app.disableHardwareAcceleration()
  await app.whenReady()

  let ids = ['test-model', 'undocumented-model', 'fixed-model']
  let fail = false
  let keyRequired = false
  const fakeKey = 'fixture-key-not-a-real-secret'
  const server = createServer((req, res) => {
    if (fail || (keyRequired && req.headers.authorization !== 'Bearer ' + fakeKey)) {
      res.writeHead(fail ? 503 : 401).end()
      return
    }
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/models') res.end(JSON.stringify({ data: ids.map(id => ({ id })) }))
    else if (req.url === '/api/experimental/model-recommendations') res.end(JSON.stringify({ recommendations: [
      { model: 'test-model', max_output_tokens: 16384 }, { model: 'fixed-model', max_output_tokens: 0 }, { model: 'undocumented-model', max_output_tokens: '9' }, { max_output_tokens: 5 },
    ] }))
    else if (req.url === '/api/ps') res.end(JSON.stringify({ models: [{ name: 'test-model', context_length: 4096 }] }))
    else if (req.url === '/api/show' && req.method === 'POST') {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        const model = JSON.parse(body).model
        if (model === 'fixed-model') {
          res.end(JSON.stringify({ capabilities: ['completion'], thinking: { values: [false], default: false }, serving_context_length: 8192 }))
          return
        }
        if (model !== 'test-model') { res.writeHead(404).end(); return }
        res.end(JSON.stringify({
          capabilities: ['completion', 'vision', 'thinking', 'tools'],
          thinking: { values: ['low', 'medium', 'high'], default: 'medium' }, serving_context_length: 131072,
          model_info: { 'general.architecture': 'fixture', 'fixture.context_length': 32768 },
        }))
      })
    } else res.writeHead(404).end()
  })

  let db = openDatabase(profile)
  let repo = repositories(db)
  let window: BrowserWindow | undefined
  let service: Awaited<ReturnType<typeof createCatalog>> | undefined
  const updates: CatalogReply[] = []
  try {
    assert.equal(validCatalogRequest({ action: 'login', id: 'openai', method: 'password' }), false)
    assert.equal(validCatalogRequest({ action: 'enable', id: 'openai', enabled: 'yes' }), false)
    assert.equal(validCatalogRequest({ action: 'answer', prompt: 1, value: fakeKey }), true)
    assert.equal(validCatalogRequest({ action: 'snapshot', path: 'fixture' }), false)
    assert.equal(validCatalogRequest({ action: 'login', id: 'openai', method: 'api_key', key: fakeKey }), false)
    assert.equal(validCatalogRequest({ action: 'read-credentials' }), false)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    assert(address && typeof address !== 'string')
    assert.deepEqual(repo.enabledModels(), [])
    const appPage = pathToFileURL(path.resolve('dist/index.html')).href
    const compiledModel = JSON.stringify(['cas-legacy', 'existing'])
    const devModel = JSON.stringify(['cas-legacy', 'from-dev'])
    const legacyDir = path.join(profile, 'pi-cas-v1')
    await mkdir(legacyDir, { recursive: true })
    const legacyCredentialsFile = path.join(legacyDir, 'credentials.bin')
    await encryptedCredentials(legacyCredentialsFile).modify('cas-legacy', async () => ({ type: 'api_key', key: fakeKey }))
    const encryptedBefore = await readFile(legacyCredentialsFile)
    const legacyCatalog = JSON.stringify({ disabled: ['example-disabled'], endpoints: [{
      id: 'cas-legacy', name: 'Ollama existente', url: 'http://127.0.0.1:' + address.port + '/v1', kind: 'ollama',
    }], models: [] })
    await writeFile(path.join(legacyDir, 'catalog.json'), legacyCatalog)
    await writeFile(path.join(profile, 'window-state.json'), JSON.stringify({ width: 1024, height: 768, maximized: true }))
    await importFiles(profile, repo)
    const genuine = { id: 'custom-chat', kind: 'chat', title: 'User note', msgs: [{ id: 'm1', role: 'user', blocks: [{ t: 'text', text: 'Keep me' }] }], updated: 12 }
    const seedStorage = (url: string, state: object, models: string[]) => visitOrigin(url, `(() => {
      localStorage.setItem('cd19-state-v3', JSON.stringify(${JSON.stringify(state)}));
      localStorage.setItem('cas-enabled-models', JSON.stringify(${JSON.stringify(models)}));
    })()`)
    await seedStorage(appPage, {
      theme: 'dark', defaults: { model: compiledModel, effort: 'medium' },
      prefs: { modelEfforts: { [compiledModel]: 'high' }, addedProviders: ['openai'] },
      convs: [...SEED_CONVS, genuine], projects: SEED_PROJECTS, plugins: [{id: 'demo'}],
      scheduled: [{ id: 'sc1', name: 'Example', when: 'Daily' }],
    }, [compiledModel])
    await seedStorage('http://localhost:5173/', {
      theme: 'light', defaults: { model: devModel, effort: 'low' },
      prefs: { fullName: 'From dev', addedProviders: ['anthropic'], modelEfforts: { [devModel]: 'low' } },
      convs: [{ ...genuine, id: 'dev-chat', title: 'User content from development' }],
    }, [devModel])
    assert.throws(() => repo.import('interrupted', () => {
      repo.importUi({ theme: 'light' }, [JSON.stringify(['cas-interrupted', 'partial'])])
      throw new Error('interrupted')
    }))
    assert(!repo.imported('interrupted'))
    assert(!repo.enabledModels().length)
    assert.equal((repo.ui() as any).theme, undefined)
    const recovered = JSON.stringify(['cas-interrupted', 'recovered'])
    repo.import('interrupted', () => repo.importUi({}, [recovered]))
    repo.import('interrupted', () => { throw new Error('The import must be idempotent') })
    assert.deepEqual(repo.enabledModels(), [recovered])
    repo.setModel(recovered, false)
    await importBrowser(repo, appPage)
    const imported = repo.ui() as any
    assert.equal(imported.theme, 'dark')
    assert.equal(imported.prefs.fullName, 'From dev')
    assert.equal(imported.defaults.model, compiledModel)
    assert.deepEqual(imported.prefs.modelEfforts, { [compiledModel]: 'high', [devModel]: 'low' })
    assert.deepEqual(imported.convs.map((c: any) => c.id), ['custom-chat', 'dev-chat'])
    assert.deepEqual(imported.projects, [])
    assert.deepEqual(imported.scheduled, [])
    assert(!imported.plugins)
    assert.deepEqual(repo.enabledModels().sort(), [compiledModel, devModel].sort())
    assert.equal(repo.window()?.width, 1024)
    assert.equal(repo.catalog().endpoints[0].id, 'cas-legacy')
    assert.equal(await readFile(path.join(legacyDir, 'catalog.json'), 'utf8'), legacyCatalog)
    assert.deepEqual(await readFile(legacyCredentialsFile), encryptedBefore)
    assert(!(await readFile(path.join(profile, 'cas.sqlite'))).includes(Buffer.from(fakeKey)))
    repo.saveUi({ theme: 'system', defaults: { model: '' } })
    repo.setModel(compiledModel, false)
    await importBrowser(repo, appPage)
    assert.equal((repo.ui() as any).theme, 'system')
    assert(!repo.enabledModels().includes(compiledModel))
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])

    const sharedCredentials = encryptedCredentials(legacyCredentialsFile)
    const protection = executionProtection(profile, () => sharedCredentials)
    process.env.PI_OAUTH_CALLBACK_HOST = '0.0.0.0'
    service = await createCatalog(reply => updates.push(reply), repo, sharedCredentials)
    assert.equal(process.env.PI_OAUTH_CALLBACK_HOST, '127.0.0.1')
    assert((await protection.secrets()).includes(fakeKey))
    const initial = (await service.request({ action: 'snapshot' })).catalog!
    assert(initial.providers.some(p => p.id === 'openai-codex' && p.oauth))
    assert(initial.providers.some(p => p.id === 'anthropic' && p.apiKey))
    assert(initial.models.some(m => m.provider === 'anthropic' && m.context && m.levels.length && m.input?.includes('image')))
    assert(!initial.models.some(m => m.source === 'Pi' && m.available), 'fixture process must not use ambient credentials')
    assert(initial.providers.find(p => p.id === 'cas-legacy')?.authenticated)
    assert(!JSON.stringify(initial).includes(fakeKey))
    await service.request({ action: 'remove', id: 'cas-legacy' })

    const result = (await service.request({
      action: 'endpoint', kind: 'ollama', name: 'Ollama de prueba', url: 'http://127.0.0.1:' + address.port + '/v1',
    })).catalog!
    const provider = result.providers.find(p => p.custom)!
    assert(provider.available)
    const model = result.models.find(m => m.provider === provider.id && m.modelId === 'test-model')!
    assert.equal(model.context, 32768)
    assert.equal(model.effectiveContext, 4096)
    // The loaded capacity Ollama reports wins over what it says it serves with; the output limit is the recommended one, only when it is valid.
    assert.equal(model.effectiveContextSource, 'observed')
    assert.equal(model.output, 16384)
    const unloaded = result.models.find(m => m.provider === provider.id && m.modelId === 'fixed-model')!
    assert.equal(unloaded.effectiveContext, 8192)
    assert.equal(unloaded.effectiveContextSource, 'served')
    assert.equal(unloaded.output, undefined)
    assert.equal(result.models.find(m => m.modelId === 'undocumented-model')?.output, undefined)
    assert.equal(model.modelTools, true)
    assert.equal(model.tools, undefined)
    assert.equal(model.reasoning, true)
    assert.deepEqual(model.levels, ['low', 'medium', 'high'])
    assert.equal(model.defaultEffort, 'medium')
    assert.equal(result.models.find(m => m.modelId === 'undocumented-model')?.context, undefined)

    ipcMain.handle('catalog:request', (_event, value: unknown) =>
      validCatalogRequest(value) ? service!.request(value) : { error: 'Invalid request' })
    ipcMain.handle('persistence:request', (_event, request: unknown) => persistenceRequest(repo, request))
    assert(persistenceRequest(repo, { action: 'model', id: 'bad-id', enabled: true }).error)
    assert(!persistenceRequest(repo, { action: 'save', changes: { prefs: { apiKey: fakeKey } } }).error)
    assert(!JSON.stringify(repo.ui()).includes(fakeKey))
    ipcMain.handle('theme:set', () => false)
    // The search of Configuración mounts every section, among them the one of folders, which asks Main for its registry.
    ipcMain.handle('environment:request', () => ({ error: 'Registro de carpetas no disponible.' }))
    ipcMain.handle('win:zoom', () => {})
    window = new BrowserWindow({
      width: 1280, height: 800, show: false,
      webPreferences: {
        preload: path.resolve('dist-electron/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false,
      },
    })
    await window.loadFile(path.resolve('dist/index.html'))
    window.webContents.debugger.attach('1.3')
    const evaluated = await window.webContents.debugger.sendCommand('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `(async () => {
      const frame = () => new Promise(resolve => setTimeout(resolve, 35))
      const button = (root, label) => [...root.querySelectorAll('button')].find(b => b.innerText.trim() === label)
      const click = async (root, label) => {
        const target = button(root, label)
        if (!target) throw new Error('Missing button: ' + label)
        target.click()
        await frame()
      }
      await window.desktop.catalog({action: 'snapshot'})
      for (let i = 0; i < 50 && !document.querySelector('.model-select'); i++) await frame()
      if (!document.querySelector('.model-select')) throw new Error('CAS did not mount: ' + document.body.innerText)
      await frame()
      window.dispatchEvent(new KeyboardEvent('keydown', {key: ',', ctrlKey: true}))
      await frame()
      // Búsqueda de Configuración: sobre lo que las secciones muestran de verdad, sin tildes ni mayúsculas.
      {
        const box = document.querySelector('.setm')
        const field = box.querySelector('.snav .srch input')
        const type = async value => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); await frame(); await frame() }
        const menu = () => document.querySelector('.sres-menu')
        const labels = () => [...(menu()?.querySelectorAll('.sres-row') ?? [])].map(row => row.innerText.trim())
        const navNames = () => [...box.querySelectorAll('.snav .row')].map(row => row.innerText.trim())
        const before = navNames(), content = box.querySelector('.scont').innerText
        const label = box.querySelector('.snav .srch')
        if (document.activeElement !== field || document.querySelector('.sres-menu')) throw new Error('Opening Configuración must focus the search field with no results shown')
        await type('ZOOM')
        if (!labels().includes('Apariencia') || !labels().includes('Zoom')) throw new Error('Search by title failed: ' + labels().join(' | '))
        if (menu().querySelector('.tgl, button.btn, input')) throw new Error('A result must not hold controls')
        if (menu().querySelector('mark')?.innerText.toLowerCase() !== 'zoom') throw new Error('The match must be highlighted')
        if (menu().getBoundingClientRect().width < label.getBoundingClientRect().width * 1.4) throw new Error('The menu must be wider than the field')
        if (navNames().join() !== before.join() || box.querySelector('.scont').innerText !== content) throw new Error('Searching must leave the navigation and the section as they are')
        await type('conversacion')
        if (!labels().includes('Ancho de la conversación')) throw new Error('Search without accents failed: ' + labels().join(' | '))
        await type('desplazarse al final')
        if (!labels().some(text => text.startsWith('Desplazarse al final'))) throw new Error('Search by title failed: ' + labels().join(' | '))
        await type('quedarte en la parte que estás leyendo')
        if (!labels().some(text => text.startsWith('Desplazarse al final'))) throw new Error('Search by description failed: ' + labels().join(' | '))
        await type('e')
        if (![...menu().querySelectorAll('.sres-more')].some(item => item.innerText.trim().startsWith('+') && item.innerText.trim().endsWith(' más'))) throw new Error('A category with more results must say how many are left')
        {
          const rowsBefore = menu().querySelectorAll('.sres-row').length, more = menu().querySelector('.sres-more'), left = Number(more.innerText.trim().slice(1).split(' ')[0])
          const heightBefore = menu().scrollHeight
          more.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); more.click()
          await new Promise(resolve => setTimeout(resolve, 150))
          if (menu().querySelectorAll('.sres-row').length !== rowsBefore + left) throw new Error('«+N más» must show every remaining result of its category')
          if (more.isConnected && more.innerText.trim() === '+' + left + ' más') throw new Error('The counter must disappear once expanded')
          if (menu().scrollHeight < heightBefore) throw new Error('The menu must fit what was expanded')
          if (field.value !== 'e' || document.activeElement !== field) throw new Error('Expanding must keep the text and the focus of the field')
          if (!menu() || box.querySelector('.scont').innerText !== content) throw new Error('Expanding must neither close the menu nor navigate')
          if (menu().innerText.includes('Mostrar menos')) throw new Error('No «Mostrar menos» in the references')
        }
        for (const query of ['x', 'cronologia']) {
          await type(query)
          const rows = [...menu().querySelectorAll('.sres-row')]
          if (rows.some(row => !row.innerText.trim())) throw new Error('A result must have a title: ' + query)
          if (rows.some(row => row.innerText.length > 60 || row.innerText.includes('Elige cuánta') || row.innerText.includes('Solo local') || row.innerText.includes('ShellEdiciones'))) throw new Error('A result must show only its title: ' + rows.map(row => row.innerText.trim()).join(' | '))
          if (menu().lastElementChild.getBoundingClientRect().bottom + 8 < menu().getBoundingClientRect().bottom) throw new Error('The menu must fit its content')
        }
        await type('zzzz')
        if (menu().innerText.trim() !== 'No hay configuraciones coincidentes' || navNames().join() !== before.join() || box.querySelector('.scont').innerText !== content) throw new Error('Empty result is wrong: ' + menu().innerText)
        await type('zoom')
        const zoom = [...menu().querySelectorAll('.sres-row.opt')].find(row => row.innerText.trim() === 'Zoom')
        zoom.click()
        await frame(); await frame()
        await new Promise(resolve => setTimeout(resolve, 400))
        const marked = () => [...box.querySelectorAll('.scont .sres-flash')]
        if (menu() || field.value !== '' || !box.querySelector('.scont').innerText.includes('Fuente de la interfaz')) throw new Error('Opening a result must close the menu, clear the field and show its section')
        if (!marked().some(item => item.innerText.startsWith('Zoom')) || navNames().join() !== before.join()) throw new Error('The chosen setting must be marked')
        await new Promise(resolve => setTimeout(resolve, 2200))
        if (marked().length) throw new Error('The mark must go away')
        await type('tema'); await type('')
        if (menu() || !box.querySelector('.scont').innerText.includes('Fuente de la interfaz')) throw new Error('Clearing must leave the section as it was')
        document.querySelector('.setm .hd [aria-label=Cerrar]').click()
        await frame()
        window.dispatchEvent(new KeyboardEvent('keydown', {key: ',', ctrlKey: true}))
        await frame()
      }
      await click(document, 'Proveedores')
      const settings = document.querySelector('.setm')
      const content = settings.querySelector('.scont')
      const size = [settings.offsetWidth, settings.offsetHeight]
      if (button(settings.querySelector('.snav'), 'Modelos')) throw new Error('Legacy navigation is visible')
      await click(content, 'Agregar proveedor')
      if (!content.innerText.includes('Proveedores populares') || !content.innerText.includes('LM Studio')) throw new Error('Missing catalog groups: ' + content.innerText)
      await click(content, 'Proveedores')
      Array.from(content.querySelectorAll('.pc-row')).find(row => row.innerText.includes('Ollama de prueba')).click()
      await frame()
      await click(content, 'Avanzado')
      if (!content.querySelector('input[name=url]').value.endsWith('/v1')) throw new Error('Existing endpoint was not restored')
      await click(content, 'Modelos')
      const row = [...content.querySelectorAll('.pc-model')].find(r => r.innerText.includes('test-model'))
      if (!row.innerText.includes('Visión') || !row.innerText.includes('Razonamiento')) throw new Error('Missing known capabilities: ' + row.innerText)
      row.querySelector('.pc-model-title').click()
      await frame()
      if (!row.innerText.includes((4096).toLocaleString('es-AR'))) throw new Error('Missing effective context: ' + row.innerText)
      if (settings.offsetWidth !== size[0] || settings.offsetHeight !== size[1]) throw new Error('Settings dialog resized during navigation')
      row.querySelector('[role=switch]').click()
      await frame()
      await click(settings.querySelector('.snav'), 'General')
      await click(content, 'Seleccionar modelo')
      const item = [...document.querySelectorAll('.menu .mi')].find(b => b.querySelector('.txt')?.firstChild?.textContent === 'test-model')
      item.click()
      await frame()
      const picker = document.querySelector('.scont .model-select')
      if (!picker.innerText.includes('Medio')) throw new Error('Ollama default effort was not selected')
      picker.click()
      await frame()
      const effortItem = [...document.querySelectorAll('.menu .mi')].find(b => b.querySelector('.txt')?.textContent === 'Esfuerzo')
      effortItem.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}))
      await frame()
      const efforts = [...document.querySelectorAll('.msub .mi')].map(b => b.innerText.trim()).join(',')
      if (efforts !== 'Bajo,Medio,Alto') throw new Error('Unexpected effort choices: ' + efforts)
      await click(document.querySelector('.msub'), 'Alto')
      if (!picker.innerText.includes('Alto')) throw new Error('Selected effort is missing from the model button')
      await click(settings.querySelector('.snav'), 'Proveedores')
      Array.from(content.querySelectorAll('.pc-row')).find(row => row.innerText.includes('Ollama de prueba')).click()
      await frame()
      await click(content, 'Modelos')
      for (const name of ['undocumented-model', 'fixed-model']) {
        content.querySelector('[aria-label="Habilitar ' + name + '"]').click()
        await frame()
      }
      await click(settings.querySelector('.snav'), 'General')
      const choose = async name => {
        document.querySelector('.scont .model-select').click()
        await frame()
        const option = [...document.querySelectorAll('.menu .mi')].find(b => b.querySelector('.txt')?.firstChild?.textContent === name)
        option.click()
        await frame()
      }
      const assertNoEffort = async (name, expected) => {
        await choose(name)
        const current = document.querySelector('.scont .model-select')
        if (!current.title.includes(expected)) throw new Error('Incorrect capability for ' + name + ': ' + current.title)
        current.click()
        await frame()
        if ([...document.querySelectorAll('.menu .mi')].some(b => b.querySelector('.txt')?.textContent === 'Esfuerzo')) {
          throw new Error('Unexpected effort submenu for ' + name)
        }
        const next = [...document.querySelectorAll('.menu .mi')].find(b => b.querySelector('.txt')?.firstChild?.textContent === name)
        next.click()
        await frame()
      }
      await assertNoEffort('undocumented-model', 'Desconocido')
      await assertNoEffort('fixed-model', 'No configurable')
      await choose('test-model')
      if (!document.querySelector('.scont .model-select').innerText.includes('Alto')) throw new Error('Changing models reset the saved effort')
      document.querySelector('.setm .hd .ib').click()
      await frame()
      return document.querySelector('.selrow .model-select').innerText.includes('Alto') && typeof require === 'undefined'
    })().catch(error => String(error) + ' — ' + error.stack)` })
    assert(!evaluated.exceptionDetails, JSON.stringify(evaluated.exceptionDetails))
    const ui = evaluated.result.value
    assert.equal(ui, true, String(ui))
    window.destroy()
    window = undefined
    ipcMain.removeHandler('catalog:request')
    ipcMain.removeHandler('theme:set')
    ipcMain.removeHandler('persistence:request')
    ipcMain.removeHandler('win:zoom')

    keyRequired = true
    const disconnected = (await service.request({ action: 'check', id: provider.id })).catalog!
    assert.equal(disconnected.providers.find(p => p.id === provider.id)?.available, false)
    const { login } = await service.request({ action: 'login', id: provider.id, method: 'api_key' })
    assert(login?.prompt)
    await service.request({ action: 'answer', prompt: login.prompt.id, value: fakeKey })
    for (let i = 0; i < 100 && (await service.request({ action: 'status' })).login?.active; i++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert(updates.some(r => r.catalog?.providers.some(p => p.id === provider.id && p.authenticated)))
    assert.equal(redactText(`before ${fakeKey} after`, await protection.secrets()), 'before [REDACTADO] after')
    assert(!JSON.stringify(updates).includes(fakeKey))
    assert(!(await readFile(path.join(profile, 'pi-cas-v1', 'credentials.bin'))).includes(Buffer.from(fakeKey)))

    fail = true
    const failed = (await service.request({ action: 'refresh' })).catalog!
    assert.equal(failed.models.find(m => m.id === model.id)?.retired, false)
    assert.equal(failed.models.find(m => m.id === model.id)?.available, false)
    fail = false
    ids = ['new-model']
    const updated = (await service.request({ action: 'refresh' })).catalog!
    assert.equal(updated.models.find(m => m.id === model.id)?.retired, true)
    assert(updated.models.some(m => m.modelId === 'new-model' && m.available))
    const pendingLogin = await service.request({ action: 'login', id: provider.id, method: 'api_key' })
    assert(pendingLogin.login?.prompt)
    await service.request({ action: 'cancel' })
    for (let i = 0; i < 100 && (await service.request({ action: 'status' })).login?.active; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert(updates.some(reply => reply.error === 'Autenticación cancelada.'))
    // Native OpenRouter OAuth binds an ephemeral callback port. Never open the browser or submit a code.
    await service.request({ action: 'login', id: 'openrouter', method: 'oauth' })
    let callback: string | undefined
    for (let i = 0; i < 100 && !callback; i++) {
      callback = (await service.request({ action: 'status' })).login?.prompt?.placeholder
      if (!callback) await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert(callback?.startsWith('http://127.0.0.1:'))
    const invalidCallback = new URL('/not-a-callback', callback)
    assert.equal((await fetch(invalidCallback)).status, 404)
    await service.close()
    await assert.rejects(fetch(invalidCallback, { signal: AbortSignal.timeout(1000) }))
    db.close()
    db = openDatabase(profile)
    repo = repositories(db)
    assert.equal((repo.ui() as any).defaults.model, model.id)
    // Code remembers its last permission mode independently of Chat's default.
    assert.equal((cleanUi({ prefs: { codePermission: 'Plan' } }) as any).prefs.codePermission, 'Plan')
    assert.equal((cleanUi({ prefs: { codePermission: 'Omitir' } }) as any).prefs.codePermission, undefined)
    repo.saveUi(cleanUi({ prefs: { codePermission: 'Manual' }, defaults: { perm: 'Automático' } }) as Record<string, unknown>)
    assert.equal((repo.ui() as any).prefs.codePermission, 'Manual')
    assert.equal((repo.ui() as any).defaults.perm, 'Automático')
    assert.equal((repo.ui() as any).prefs.modelEfforts[model.id], 'high')
    assert(repo.enabledModels().includes(model.id))
    assert(!(await readFile(path.join(profile, 'cas.sqlite'))).includes(Buffer.from(fakeKey)))
    service = await createCatalog(() => {}, repo)
    const restored = (await service.request({ action: 'snapshot' })).catalog!
    assert(restored.models.some(m => m.modelId === 'new-model' && m.available))
    assert.equal(restored.models.find(m => m.id === model.id)?.retired, true)
    const disabled = (await service.request({ action: 'enable', id: provider.id, enabled: false })).catalog!
    assert(!disabled.models.some(m => m.provider === provider.id && m.available))
    await service.request({ action: 'logout', id: provider.id })
    await service.request({ action: 'remove', id: provider.id })
    const removed = (await service.request({ action: 'snapshot' })).catalog!
    assert(!removed.providers.some(p => p.id === provider.id))
    assert(removed.models.some(m => m.id === model.id && m.retired))
    console.log('SQLite, migración desde ambos orígenes, integridad, Pi, IPC y DPAPI: OK')
    process.exitCode = 0
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  } finally {
    window?.destroy()
    await service?.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
    db.close()
    const temp = path.resolve(os.tmpdir())
    if (path.dirname(profile) === temp && path.basename(profile).startsWith('cas-catalog-test-')) {
      await rm(profile, { recursive: true, force: true }).catch(() => {})
    }
    app.exit(process.exitCode ?? 1)
  }
}

void main().catch(error => { console.error(error); app.exit(1) })
