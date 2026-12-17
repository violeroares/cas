import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openDatabase } from '../electron/database'
import { localFolders } from '../electron/local-folders'
import { localProcessSupervisor } from '../electron/local-process-tools'
import { workspaces } from '../electron/workspaces'
import { executionProtection, outputRedactor, toolEnvironment } from '../electron/execution-protection'
import { localExecutionService } from '../electron/local-execution'
import { createAgentSession, createExtensionRuntime, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent'

if (process.platform !== 'win32') {
  console.log('E3.5.4: PowerShell nativo requiere Windows.')
  process.exit(0)
}

const profile = await mkdtemp(path.join(tmpdir(), 'cas-local-processes-test-'))
const privateProfile = path.join(profile, 'cas-private-profile')
await mkdir(privateProfile)
const db = openDatabase(privateProfile)
const protection = executionProtection(privateProfile)
const supervisor = localProcessSupervisor(protection)
const executionService = localExecutionService(protection)
const folders = localFolders(db, undefined, undefined, id => { supervisor.revokeFolder(id); executionService.revokeFolder(id) })
const spaces = workspaces(db, folders, id => { supervisor.invalidateWorkspace(id); executionService.invalidateWorkspace(id) })
const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
const exists = async (file: string) => {
  try { await stat(file); return true } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
}
async function waitFile(file: string) {
  for (let i = 0; i < 100; i++) { if (await exists(file)) return; await delay(50) }
  throw new Error('No apareció el marcador de proceso esperado.')
}

try {
  const root = path.join(profile, 'one'), other = path.join(profile, 'two')
  await mkdir(root); await mkdir(other)
  const first = await folders.select(async () => root, async () => true)
  const second = await folders.select(async () => other, async () => true)
  assert('folder' in first && 'folder' in second)
  const one = first.folder.selection.folderId, two = second.folder.selection.folderId
  const workspaceId = await spaces.save({ name: 'Prueba', folders: [{ folderId: one }, { folderId: two }] })
  const execution = { environmentId: 'local', mode: 'local-trusted' as const }
  await assert.rejects(executionService.prepare(spaces, 'isolated', { ...execution, mode: 'local-isolated', folderId: one }))
  await assert.rejects(executionService.prepare(spaces, 'scratch', execution))
  await assert.rejects(executionService.prepare(spaces, 'ambiguous', { ...execution, workspaceId, folderId: one }))
  const prepared = await executionService.prepare(spaces, 'prepared-multi', { ...execution, folderIds: [two, one] })
  const preparedNamed = await executionService.prepare(spaces, 'prepared-named', { ...execution, workspaceId })
  const preparedSingle = await executionService.prepare(spaces, 'prepared-single', { ...execution, folderId: one })
  assert.equal(prepared.cwd, second.folder.path)
  assert.equal(preparedNamed.cwd, first.folder.path)
  assert.equal(preparedSingle.cwd, first.folder.path)
  assert(prepared.tools.every(tool => tool.defaultActive === false))
  assert.deepEqual(prepared.tools.map(tool => tool.name), ['read', 'write', 'edit', 'ls', 'find', 'powershell'])
  await writeFile(path.join(root, 'prepared.txt'), 'fixture')
  assert.match(JSON.stringify(await prepared.tools[0].execute('read', { path: path.join(root, 'prepared.txt') })), /fixture/)
  await assert.rejects(preparedSingle.tools[0].execute('other', { path: path.join(other, 'private.txt') }))
  const runtime = await ModelRuntime.create({ authPath: path.join(privateProfile, 'fixture-auth.json'), modelsPath: null, modelsStorePath: path.join(privateProfile, 'fixture-models.json'), refreshOnCreate: false })
  const model = runtime.getModels('anthropic')[0]
  assert(model)
  const empty = () => ({ diagnostics: [], skills: [], prompts: [], themes: [] })
  const { session } = await createAgentSession({ cwd: prepared.cwd, agentDir: privateProfile, modelRuntime: runtime, model,
    sessionManager: SessionManager.inMemory(prepared.cwd), settingsManager: SettingsManager.inMemory(),
    noTools: 'all', tools: prepared.tools.map(tool => tool.name), customTools: [...prepared.tools],
    resourceLoader: { getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
      getSkills: empty, getPrompts: empty, getThemes: empty, getAgentsFiles: () => ({ agentsFiles: [] }),
      getSystemPrompt: () => 'Fixture without inference.', getSystemPromptSource: () => undefined,
      getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources: () => {}, reload: async () => {} },
  })
  try {
    assert.deepEqual(session.getActiveToolNames().sort(), prepared.tools.map(tool => tool.name).sort())
    assert.deepEqual(session.getCallableToolNames().sort(), prepared.tools.map(tool => tool.name).sort())
    const piRead = session.getToolDefinition('read')!
    assert.match(JSON.stringify(await piRead.execute('native-read', { path: path.join(root, 'prepared.txt') })), /fixture/)
    await assert.rejects(piRead.execute('protected', { path: path.join(privateProfile, 'cas.sqlite') }), /internos|fuera/)
  } finally { session.dispose() }
  await executionService.closeSession('prepared-multi')
  await assert.rejects(prepared.tools[0].execute('closed', { path: path.join(root, 'prepared.txt') }), /vigente/)
  await executionService.closeSession('prepared-named')
  await executionService.closeSession('prepared-single')
  console.log('E3.6: preparación Main compartida, definiciones Pi explícitas, alcances individuales/múltiples/entorno y cierre OK (sin inferencia)')
  const single = await spaces.bindLocalFileScopes({ folderId: one })
  const multiple = await spaces.bindLocalFileScopes({ folderIds: [two, one] })
  const named = await spaces.bindLocalFileScopes({ workspaceId })
  const shell = supervisor.createTool('single', single)
  const multiShell = supervisor.createTool('multi', multiple)
  const envShell = supervisor.createTool('workspace', named)
  const result = await shell.execute('versions', { command: 'Write-Output (Get-Location).Path; git --version; node --version' })
  const output = JSON.stringify(result.content)
  assert.match(output, /git version/); assert.match(output, /v\d+\.\d+\.\d+/)
  assert(output.includes(JSON.stringify(root).slice(1, -1)))
  assert(JSON.stringify((await multiShell.execute('multi-cwd', { command: '(Get-Location).Path' })).content).includes(JSON.stringify(other).slice(1, -1)))
  assert(JSON.stringify((await envShell.execute('env-cwd', { command: '(Get-Location).Path' })).content).includes(JSON.stringify(root).slice(1, -1)))
  assert.equal((await shell.execute('failed', { command: 'exit 7' })).isError, true)
  process.env.CAS_TEST_PRIVATE_TOKEN = 'fictional-test-secret'
  try {
    const env = await shell.execute('env', { command: 'if ($env:CAS_TEST_PRIVATE_TOKEN -or $env:PI_SESSION_FILE) { exit 9 }; node -e "if(process.env.CAS_TEST_PRIVATE_TOKEN||process.env.PI_SESSION_FILE||process.env.ELECTRON_RUN_AS_NODE)process.exit(9)"; if($LASTEXITCODE -ne 0){exit 9}; Write-Output clean' })
    assert.match(JSON.stringify(env.content), /clean/)
    assert(!env.isError)
    const filtered = toolEnvironment({ Path: `relative;${privateProfile};${process.env.PATH}`, PI_SESSION_FILE: 'fixture', CAS_TEST_PRIVATE_TOKEN: 'fixture' }, protection)
    assert(!filtered.PI_SESSION_FILE && !filtered.CAS_TEST_PRIVATE_TOKEN)
    assert(!filtered.Path?.split(';').includes('relative') && !filtered.Path?.includes(privateProfile))
    const chunks: Buffer[] = []
    const redactor = outputRedactor(['fictional-test-secret', 'fictional-test'], data => chunks.push(data))
    redactor.append(Buffer.from('normal '))
    assert.equal(Buffer.concat(chunks).toString(), 'normal ')
    redactor.append(Buffer.from('fictional-test-'))
    assert.equal(Buffer.concat(chunks).toString(), 'normal ')
    redactor.append(Buffer.from('secret end')); redactor.finish()
    assert.equal(Buffer.concat(chunks).toString(), 'normal [REDACTADO] end')
    const updates: unknown[] = []
    const redacted = await shell.execute('redact', { command: "[Console]::Write('fictional-test-'); Start-Sleep -Milliseconds 250; [Console]::WriteLine('secret'); Write-Output ('x'*100000)" }, undefined, update => updates.push(update))
    const visible = JSON.stringify([updates, redacted])
    assert.doesNotMatch(visible, /fictional-test-secret|fictional-test-/)
    const outputPath = redacted.details?.fullOutputPath
    assert(typeof outputPath === 'string')
    const saved = await readFile(outputPath, 'utf8')
    assert.match(saved, /\[REDACTADO\]/)
    assert.doesNotMatch(saved, /fictional-test-secret/)
    const internal = await folders.select(async () => privateProfile, async () => true)
    assert('folder' in internal)
    const internalScopes = await spaces.bindLocalFileScopes({ folderId: internal.folder.selection.folderId })
    assert.throws(() => supervisor.createTool('private', internalScopes), /internos/)
  } finally { delete process.env.CAS_TEST_PRIVATE_TOKEN }

  let partial = false
  let settled = false
  const streaming = shell.execute('stream', { command: 'Write-Output first; Start-Sleep -Milliseconds 800; Write-Output last' }, undefined, update => {
    if (JSON.stringify(update.content).includes('first')) { assert(!settled); partial = true }
  }).finally(() => { settled = true })
  await assert.rejects(shell.execute('duplicate', { command: 'exit 0' }), /activa/)
  const independent = await multiShell.execute('independent', { command: 'Write-Output independent' })
  assert.match(JSON.stringify(independent.content), /independent/)
  assert.match(JSON.stringify((await streaming).content), /last/)
  assert(partial)
  await assert.rejects(shell.execute('timeout', { command: 'Start-Sleep -Seconds 6', timeout: 0.5 }), /timed out/)

  // The fixture has a bounded lifetime even if native supervision fails.
  const child = path.join(root, 'child.cjs'), parent = path.join(root, 'parent.cjs')
  await writeFile(child, "const fs=require('node:fs');const [ready,late]=process.argv.slice(2);fs.writeFileSync(ready,'ready');setTimeout(()=>fs.writeFileSync(late,'survived'),2500)")
  await writeFile(parent, "const {spawn}=require('node:child_process');const [script,ready,late,mode]=process.argv.slice(2);const child=spawn(process.execPath,[script,ready,late],{stdio:'ignore',detached:mode==='detached',windowsHide:true});if(mode==='detached') child.unref();else setTimeout(()=>{},3500)")
  const run = (name: string, mode = 'attached') => {
    const ready = path.join(root, `${name}.ready`), late = path.join(root, `${name}.late`)
    return { ready, late, command: `node ${quote(parent)} ${quote(child)} ${quote(ready)} ${quote(late)} ${quote(mode)}` }
  }
  const cancelProbe = run('cancel')
  const controller = new AbortController()
  const cancelled = assert.rejects(shell.execute('cancel', { command: cancelProbe.command }, controller.signal), /aborted/)
  await waitFile(cancelProbe.ready); controller.abort(); await cancelled
  await delay(2700)
  assert(!await exists(cancelProbe.late), 'El descendiente ordinario sobrevivió a la cancelación nativa.')

  const revokeProbe = run('revoke')
  const revocation = assert.rejects(multiShell.execute('revoke', { command: revokeProbe.command }), /revocada/)
  await waitFile(revokeProbe.ready); assert(folders.revoke(one)); await revocation
  await delay(2700)
  assert(!await exists(revokeProbe.late))
  await assert.rejects(shell.execute('obsolete', { command: 'exit 0' }), /confianza/)
  assert('folder' in await folders.reauthorize(one, async () => true))
  await assert.rejects(shell.execute('still-obsolete', { command: 'exit 0' }), /confianza/)
  const fresh = supervisor.createTool('fresh', await spaces.bindLocalFileScopes({ folderId: one }))
  assert(!(await fresh.execute('fresh', { command: 'exit 0' })).isError)

  const currentEnv = supervisor.createTool('environment', await spaces.bindLocalFileScopes({ workspaceId }))
  const unlinkProbe = run('unlink')
  const unlinked = assert.rejects(currentEnv.execute('unlink', { command: unlinkProbe.command }), /vínculo/)
  await waitFile(unlinkProbe.ready)
  await spaces.save({ name: 'Prueba', folders: [{ folderId: one }] }, workspaceId)
  await unlinked
  await delay(2700)
  assert(!await exists(unlinkProbe.late))
  await assert.rejects(currentEnv.execute('stale-workspace', { command: 'exit 0' }), /vínculo/)

  const large = await fresh.execute('large', { command: "Write-Output ('x' * 100000)" })
  const outputPath = large.details?.fullOutputPath
  assert(typeof outputPath === 'string' && await exists(outputPath))
  await supervisor.closeSession('fresh')
  assert(!await exists(outputPath))
  await assert.rejects(fresh.execute('closed-session', { command: 'exit 0' }), /sesión/)

  // A secondary root can be replaced without changing the shell cwd. Its identity still matters.
  const replacement = supervisor.createTool('replacement', await spaces.bindLocalFileScopes({ folderIds: [one, two] }))
  const replacementProbe = run('replacement')
  const replaced = assert.rejects(replacement.execute('replacement', { command: replacementProbe.command }), /confianza/)
  await waitFile(replacementProbe.ready)
  await rename(other, path.join(profile, 'original-two'))
  await mkdir(other)
  await replaced
  await delay(2700)
  assert(!await exists(replacementProbe.late))
  await assert.rejects(replacement.execute('changed', { command: 'exit 0' }), /confianza/)

  // Pi's shell can return while a detached descendant remains. The Job must retain ownership.
  const detached = run('detached', 'detached')
  const detachedShell = supervisor.createTool('detached', await spaces.bindLocalFileScopes({ folderId: one }))
  let parentReturned = false
  let completed = false
  const detachedExecution = assert.rejects(detachedShell.execute('detached', { command: detached.command + '; Write-Output parent-returned' }, undefined, update => {
    if (JSON.stringify(update.content).includes('parent-returned')) parentReturned = true
  }).finally(() => { completed = true }), /aborted/)
  await waitFile(detached.ready)
  for (let i = 0; i < 30 && !parentReturned; i++) await delay(50)
  assert(parentReturned)
  await delay(150)
  assert(!completed, 'El trabajo se liberó antes de que terminara su descendiente.')
  assert.equal(supervisor.activeCount(), 1)
  supervisor.cancel('detached')
  await detachedExecution
  await delay(2700)
  assert(!await exists(detached.late))
  console.log('E3.5.4: Job Object retuvo y canceló el descendiente desacoplado tras finalizar el shell.')

  const closeProbe = run('close', 'detached')
  const closing = supervisor.createTool('shutdown', await spaces.bindLocalFileScopes({ folderId: one }))
  const shutdown = assert.rejects(closing.execute('shutdown', { command: closeProbe.command }), /aborted/)
  await waitFile(closeProbe.ready)
  await supervisor.shutdown(); await shutdown
  await delay(2700)
  assert(!await exists(closeProbe.late))
  assert.equal(supervisor.activeCount(), 0)
  await assert.rejects(closing.execute('closed', { command: 'exit 0' }), /cerrando/)
  console.log('E3.5.4: PowerShell/Git/Node, streaming, timeout, descendientes, revocación, vínculos y cierre con Job Objects OK.')
} finally {
  try { await Promise.all([supervisor.shutdown(), executionService.shutdown()]) } finally {
    db.close()
    // Allow any bounded probe still alive after a failed assertion to exit before removing its fixtures.
    await delay(4000)
    if (path.dirname(profile) === tmpdir() && path.basename(profile).startsWith('cas-local-processes-test-')) await rm(profile, { recursive: true, force: true })
  }
}
