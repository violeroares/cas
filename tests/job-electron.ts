import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openDatabase } from '../electron/database'
import { localFolders } from '../electron/local-folders'
import { workspaces } from '../electron/workspaces'
import { localProcessSupervisor } from '../electron/local-process-tools'
import { executionProtection } from '../electron/execution-protection'

const exists = async (file: string) => {
  try { await stat(file); return true } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error }
}
async function waitFile(file: string) {
  for (let i = 0; i < 200; i++) { if (await exists(file)) return; await delay(50) }
  throw new Error(`No apareció ${path.basename(file)}.`)
}
const quote = (value: string) => `'${value.replace(/'/g, "''")}'`

// The owner is an actual Electron Main process, using only an isolated profile and native Pi operations.
async function owner(profile: string) {
  await writeFile(path.join(profile, 'owner.started'), 'started')
  const { app } = await import('electron')
  const privateProfile = path.join(profile, 'cas-private-profile')
  assert.equal(path.resolve(app.getPath('userData')), path.resolve(privateProfile))
  await app.whenReady()
  await writeFile(path.join(profile, 'owner.started'), 'electron-ready')
  const db = openDatabase(privateProfile)
  const supervisor = localProcessSupervisor(executionProtection(privateProfile))
  const folders = localFolders(db, undefined, undefined, supervisor.revokeFolder)
  const spaces = workspaces(db, folders, supervisor.invalidateWorkspace)
  const accepted = await folders.select(async () => profile, async () => true)
  assert('folder' in accepted)
  await writeFile(path.join(profile, 'owner.started'), 'folder-ready')
  const tool = supervisor.createTool('electron', await spaces.bindLocalFileScopes({ folderId: accepted.folder.selection.folderId }))
  let parentReturned = false, closing = false
  const command = `node ${quote(path.join(profile, 'parent.cjs'))} ${quote(profile)}; Write-Output parent-returned`
  const running = tool.execute('detached', { command }, undefined, update => {
    if (JSON.stringify(update.content).includes('parent-returned')) parentReturned = true
  })
  await writeFile(path.join(profile, 'owner.started'), 'command-started')
  void running.catch(error => writeFile(path.join(profile, 'owner.error'), String(error)))
  await waitFile(path.join(profile, 'child.ready'))
  for (let i = 0; i < 100 && !parentReturned; i++) await delay(50)
  assert(parentReturned && supervisor.activeCount() === 1)
  await writeFile(path.join(profile, 'owner.ready'), 'ready')
  app.on('before-quit', event => {
    event.preventDefault()
    if (closing) return
    closing = true
    void supervisor.shutdown().then(async () => {
      await assert.rejects(running, /aborted/)
      db.close()
      await writeFile(path.join(profile, 'owner.closed'), 'closed')
      app.exit(0)
    }).catch(error => { console.error(error); app.exit(1) })
  })
  while (!closing) {
    if (await exists(path.join(profile, 'close'))) app.quit()
    await delay(50)
  }
}

async function test() {
  if (process.platform !== 'win32') return
  const electron = (await import('electron')).default
  for (const mode of ['close', 'crash']) {
    const temp = path.resolve(tmpdir())
    const profile = await mkdtemp(path.join(temp, 'cas-job-electron-test-'))
    await writeFile(path.join(profile, 'parent.cjs'), `const {spawn}=require('node:child_process');const p=process.argv[2];spawn(process.execPath,['-e',"const fs=require('node:fs'),path=require('node:path'),dir=process.argv[1];fs.writeFileSync(path.join(dir,'child.ready'),String(process.pid));setTimeout(()=>fs.writeFileSync(path.join(dir,'late'),'survived'),6000)",p],{detached:true,stdio:'ignore',windowsHide:true}).unref()`)
    const child = spawn(electron, [`--user-data-dir=${path.join(profile, 'cas-private-profile')}`, '--disable-gpu', import.meta.filename, '--job-owner', profile], { windowsHide: true, stdio: 'inherit' })
    const exit = new Promise<number | null>((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
    try {
      await waitFile(path.join(profile, 'owner.ready'))
      const childPid = Number(await readFile(path.join(profile, 'child.ready'), 'utf8'))
      assert(Number.isSafeInteger(childPid) && childPid > 0)
      // The fixture is bounded and writes a late marker only if the descendant survives.
      if (mode === 'crash') child.kill()
      else await writeFile(path.join(profile, 'close'), 'close')
      if (mode === 'close') assert.equal(await exit, 0)
      else await exit
      for (let i = 0; i < 100; i++) {
        try { process.kill(childPid, 0) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') break; throw error }
        await delay(50)
      }
      assert.throws(() => process.kill(childPid, 0), { code: 'ESRCH' })
      assert(!await exists(path.join(profile, 'late')))
      if (mode === 'close') assert(await exists(path.join(profile, 'owner.closed')))
      console.log(`E3.5.4: Electron Main ${mode}, descendiente desacoplado terminado por Job Object OK`)
    } catch (error) {
      const diagnostics = []
      for (const name of ['owner.started', 'owner.error', 'child.ready']) if (await exists(path.join(profile, name))) diagnostics.push(`${name}=${await readFile(path.join(profile, name), 'utf8')}`)
      throw new Error(`${String(error)}; Electron exit=${child.exitCode}; ${diagnostics.join(', ')}`)
    } finally {
      if (child.exitCode === null && child.signalCode === null) { child.kill(); await exit.catch(() => {}) }
      if (path.dirname(profile) === temp && path.basename(profile).startsWith('cas-job-electron-test-')) await rm(profile, { recursive: true, force: true })
    }
  }
}

const ownerIndex = process.argv.indexOf('--job-owner')
if (ownerIndex >= 0) {
  // Electron emits ready only after evaluation of the entry module finishes.
  void owner(process.argv[ownerIndex + 1]).catch(async error => { await writeFile(path.join(process.argv[ownerIndex + 1], 'owner.error'), String(error)); console.error(error); (await import('electron')).app.exit(1) })
} else await test()
