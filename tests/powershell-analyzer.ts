import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { executionProtection } from '../electron/execution-protection'
import { createPowerShellAnalyzer } from '../electron/powershell-analyzer'
import { knownCommandNames, powerShellClassifier } from '../electron/powershell-policy'

// Permisos 2.6: persistent PowerShell analyzer. Same answers as one process per command, much faster, and a worker that is replaced, never trusted, when it misbehaves.
const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'cas-analyzer-')))
const protection = executionProtection(path.join(base, 'perfil'))
const alive = (pid: number | undefined) => { if (!pid) return false; try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const open: Array<ReturnType<typeof createPowerShellAnalyzer>> = []
const make = (options: Partial<Parameters<typeof createPowerShellAnalyzer>[1]> = {}) => { const analyzer = createPowerShellAnalyzer(protection, { known: knownCommandNames, ...options }); open.push(analyzer); return analyzer }
const pids = new Set<number>()
const track = (analyzer: ReturnType<typeof createPowerShellAnalyzer>) => { const pid = analyzer.stats().pid; if (pid) pids.add(pid); return pid }

try {
  const corpus = [
    'git status', 'git rev-parse --abbrev-ref HEAD; git status -sb', '(Get-Location).Path; git log --oneline -3 2>&1', 'Get-ChildItem -Recurse | Select-Object -First 3', 'Get-Content a.txt',
    'Set-Content -Path nuevo.txt -Value hola', 'sc nuevo.txt hola', 'git status > salida.txt', 'git status 2>$null', 'Remove-Item -Recurse sub', 'rm -r sub', 'git commit -m "feat: ñandú 🚀"', 'git add a.txt sub/b.txt',
    'npm test', 'node x.js', '& .\\x.ps1', '$x = 1; Write-Output $x', 'Get-ChildItem | ForEach-Object { $_.Name }', 'if ($true) { Get-Date }', '"{`"id`":1}" | Out-String', 'Write-Output "linea1`nlinea2"',
    'git commit -m "una\nlinea\ndos"', 'Get-Content (Join-Path $env:TEMP "x")', '[System.IO.File]::Delete("a.txt")', 'Set-Alias git Remove-Item; git a.txt', 'Invoke-WebRequest https://example.com', 'curl https://example.com',
    'Get-ChildItem -Path "C:\\Users"', 'git -C .. status', 'cmd /c dir', 'a'.repeat(50_000), 'Write-Output ' + '"x" '.repeat(5000), 'sin cerrar "comillas', 'Get-Content {', '', ' ', '#solo comentario',
  ]
  const persistent = make({ timeoutMs: 20_000 })
  const oneShot = make({ timeoutMs: 20_000, persistent: false })
  persistent.warm()
  track(persistent)
  // Same tree as one process per command, command by command.
  for (const command of corpus) {
    const [a, b] = await Promise.all([persistent.parse(command, 's1'), oneShot.parse(command, 's2')])
    assert.deepEqual(a, b, 'Resultado distinto del proceso por comando: ' + command.slice(0, 60))
    assert(a, 'Debe analizarse: ' + command.slice(0, 60))
  }
  assert.equal(persistent.stats().spawned, 1, 'Todo el corpus con un único proceso')
  assert.equal(persistent.stats().fallbacks, 0)

  // Nothing leaks from one command into the next: aliases, variables and functions that a command defines are text, never executed.
  await persistent.parse('Set-Alias git Remove-Item; function Get-ChildItem { 1 }; $env:CAS_PRUEBA = "x"', 's1')
  const after = await persistent.parse('git status; Get-ChildItem', 's1') as { commands: Array<{ name: string; resolved?: { type: string; source: string } }> }
  assert.equal(after.commands[0]!.resolved?.type, 'Application'); assert(/git\.exe$/i.test(after.commands[0]!.resolved!.source)); assert.equal(after.commands[1]!.resolved?.type, 'Cmdlet')
  assert.equal(process.env.CAS_PRUEBA, undefined)

  // Speed: once warm, a command costs milliseconds instead of a process start.
  const timed = async (analyzer: ReturnType<typeof make>, count: number) => { const start = Date.now(); for (let i = 0; i < count; i++) await analyzer.parse('git status -sb; Get-ChildItem', 's1'); return (Date.now() - start) / count }
  const warm = await timed(persistent, 20), cold = await timed(oneShot, 3)
  assert(warm < 120, 'El analizador persistente debe responder en milisegundos, tardó ' + warm + ' ms por comando')
  assert(warm * 3 < cold, `Persistente ${warm} ms frente a ${cold} ms por proceso`)

  // Concurrency: many requests at once are answered in order of arrival, each with its own text.
  const many = Array.from({ length: 40 }, (_, i) => `Write-Output "comando-${i}"`)
  const results = await Promise.all(many.map(command => persistent.parse(command, 's' + (many.indexOf(command) % 4))))
  results.forEach((result, i) => assert.equal((result as { text: string }).text, many[i]))
  assert.equal(persistent.stats().spawned, 1)

  // A worker that dies between requests, or while running one, is replaced; no command is lost or answered with another's tree.
  const first = track(persistent)
  process.kill(first!); await sleep(300)
  assert.equal(((await persistent.parse('Write-Output tras-muerte', 's1')) as { text: string }).text, 'Write-Output tras-muerte')
  const second = track(persistent); assert.notEqual(second, first)
  const burst = Array.from({ length: 6 }, (_, i) => persistent.parse(`Write-Output "ráfaga-${i}"`, 's1'))
  process.kill(second!)
  const burstResults = await Promise.all(burst)
  burstResults.forEach((result, i) => assert.equal((result as { text: string } | undefined)?.text, `Write-Output "ráfaga-${i}"`, 'Tras la muerte del proceso en pleno uso'))
  assert(persistent.stats().fallbacks >= 1 || persistent.stats().spawned >= 3)

  // Recycling by number of requests, and by idle time.
  const recycled = make({ timeoutMs: 20_000, maxRequests: 3 })
  const seen = new Set<number>()
  for (let i = 0; i < 8; i++) { await recycled.parse('Get-Date', 's1'); seen.add(track(recycled)!) }
  assert(seen.size >= 3 && recycled.stats().recycled >= 2, 'El proceso debe reciclarse cada 3 solicitudes: ' + JSON.stringify(recycled.stats()))
  const idle = make({ timeoutMs: 20_000, idleMs: 400 })
  await idle.parse('Get-Date', 's1'); const idlePid = track(idle)
  await sleep(1500)
  assert.equal(idle.stats().pid, undefined); assert.equal(alive(idlePid), false, 'El proceso ocioso debe terminar')
  assert.equal(((await idle.parse('Get-Date', 's1')) as { errors: number }).errors, 0, 'Y se vuelve a iniciar bajo demanda')
  track(idle)

  // Timeout, abort, session close and shutdown all end as "not verified", and a timed-out worker is replaced.
  const slow = make({ timeoutMs: 1 })
  assert.equal(await slow.parse('Get-Date', 's1'), undefined)
  await sleep(600); assert.equal(slow.stats().pid, undefined, 'Un análisis que agota el tiempo reemplaza al proceso')
  const aborting = new AbortController(); const pending = persistent.parse('Get-Date', 's1', aborting.signal); aborting.abort()
  assert.equal(await pending, undefined)
  assert.equal(await persistent.parse('Get-Date', 's1', aborting.signal), undefined)
  const [closed, kept] = [persistent.parse('Write-Output cerrada', 'sesion-cerrada'), persistent.parse('Write-Output vigente', 'sesion-vigente')]
  persistent.close('sesion-cerrada')
  assert.equal(await closed, undefined); assert.equal(((await kept) as { text: string }).text, 'Write-Output vigente')
  assert.equal(((await persistent.parse('Write-Output despues', 'sesion-vigente')) as { text: string }).text, 'Write-Output despues', 'Cerrar una sesión no afecta a las demás')

  // The classifier on top keeps its fail-safe contract through the persistent analyzer.
  const classifier = powerShellClassifier(protection)
  assert.equal(await classifier.readOnly('Get-ChildItem', base, 'c1'), true)
  assert.equal(await classifier.readOnly('Remove-Item *', base, 'c1'), false)
  assert.equal(await powerShellClassifier(protection, 1).readOnly('Get-ChildItem', base, 'c2'), false)
  const classifierPid = classifier.stats().pid; if (classifierPid) pids.add(classifierPid)
  classifier.shutdown()
  assert.equal(await classifier.readOnly('Get-ChildItem', base, 'c1'), false)

  persistent.shutdown(); oneShot.shutdown(); recycled.shutdown(); idle.shutdown(); slow.shutdown()
  assert.equal(await persistent.parse('Get-Date', 's1'), undefined)
  await sleep(800)
  for (const pid of pids) assert.equal(alive(pid), false, 'Ningún proceso del analizador debe sobrevivir al cierre: ' + pid)
  console.log(`Permisos 2.6: analizador PowerShell persistente: ${corpus.length} comandos idénticos al proceso por comando, ${warm.toFixed(0)} ms frente a ${cold.toFixed(0)} ms, concurrencia, muerte del proceso, reciclado, ocioso, tiempo, cancelación y cierre OK.`)
} finally {
  for (const analyzer of open) analyzer.shutdown()
  await sleep(300)
  rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
