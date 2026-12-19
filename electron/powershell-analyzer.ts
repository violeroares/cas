import { spawn, type ChildProcess } from 'node:child_process'
import { getPowerShellConfig } from '@earendil-works/pi-coding-agent'
import { toolEnvironment, type ExecutionProtection } from './execution-protection'

/**
 * Permisos 2.6: the PowerShell syntax analyzer.
 *
 * PowerShell's own parser (System.Management.Automation.Language.Parser) builds the tree of a command without executing it, and command names are
 * resolved with `GetCommand` (which neither runs nor imports anything the command says). Starting `powershell.exe` for every command costs ~0.4 s,
 * so one process is kept alive and asked one command at a time, one JSON line each way. Nothing about a command survives into the next request:
 * the worker only parses text it is sent and holds no state of its own beyond PowerShell's command-discovery cache.
 *
 * Every failure (no PowerShell, timeout, malformed answer, the process dying, shutdown) resolves to `undefined`, which callers treat as "not verified".
 * If the persistent process cannot be used the analysis falls back to one process per command, exactly as before. The worker is recycled after a number
 * of requests, an age and an idle period, so a changed PATH or a leaked state never outlives them. This is not a sandbox: the worker has the user's
 * permissions like any other process, and its only input is the command text, never executed.
 */
const ANALYSIS = String.raw`$ErrorActionPreference = 'Stop'
function Invoke-Analysis($request) {
try {
  $text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($request.command))
  $known = @($request.known)
  $tokens = $null; $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)
  $nodes = @($ast.FindAll({ $true }, $true))
  $types = @($nodes | ForEach-Object { $_.GetType().Name } | Sort-Object -Unique)
  $commands = @($nodes | Where-Object { $_ -is [System.Management.Automation.Language.CommandAst] } | ForEach-Object {
    $name = $_.GetCommandName()
    $resolved = $null
    if ($name -and ($known -contains $name.ToLowerInvariant())) {
      $found = $ExecutionContext.InvokeCommand.GetCommand($name, 'Alias,Function,Cmdlet,Application')
      if ($found -and $found.CommandType -eq 'Alias') {
        $target = [string]$found.Definition
        if ($target -and ($known -contains $target.ToLowerInvariant())) { $found = $ExecutionContext.InvokeCommand.GetCommand($target, 'Cmdlet') } else { $found = $null }
      }
      if ($found) { $resolved = @{ name = [string]$found.Name; module = [string]$found.ModuleName; type = [string]$found.CommandType; source = [string]$found.Source } }
    }
    $elements = @($_.CommandElements | Select-Object -Skip 1 | ForEach-Object {
      $e = $_
      if ($e -is [System.Management.Automation.Language.CommandParameterAst]) {
        $arg = $e.Argument
        $av = $null
        if ($arg -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $av = $arg.Value }
        @{ k = 'p'; n = $e.ParameterName; hasArg = ($null -ne $arg); av = $av; x = $e.Extent.Text }
      } elseif ($e -is [System.Management.Automation.Language.StringConstantExpressionAst]) { @{ k = 's'; v = $e.Value; x = $e.Extent.Text }
      } elseif ($e -is [System.Management.Automation.Language.ConstantExpressionAst]) { @{ k = 'c'; x = $e.Extent.Text }
      } elseif ($e -is [System.Management.Automation.Language.VariableExpressionAst]) { @{ k = 'v'; splat = [bool]$e.Splatted }
      } else { @{ k = 'o'; t = $e.GetType().Name } }
    })
    @{ name = $name; op = [string]$_.InvocationOperator; resolved = $resolved; elements = $elements }
  })
  $members = @($nodes | Where-Object { $_ -is [System.Management.Automation.Language.MemberExpressionAst] } | ForEach-Object {
    @{ invoke = ($_ -is [System.Management.Automation.Language.InvokeMemberExpressionAst]); static = [bool]$_.Static
       name = $(if ($_.Member -is [System.Management.Automation.Language.StringConstantExpressionAst]) { [string]$_.Member.Value } else { $null }); target = $_.Expression.GetType().Name }
  })
  $redirects = @($nodes | Where-Object { $_ -is [System.Management.Automation.Language.RedirectionAst] } | ForEach-Object {
    if ($_ -is [System.Management.Automation.Language.FileRedirectionAst]) { @{ file = $true; target = $_.Location.Extent.Text; value = $(if ($_.Location -is [System.Management.Automation.Language.StringConstantExpressionAst]) { [string]$_.Location.Value } else { $null }); append = [bool]$_.Append; stream = [string]$_.FromStream } } else { @{ file = $false; target = $null } }
  })
  @{ errors = @($errors).Count; types = $types; commands = $commands; text = $text; members = $members; redirects = $redirects }
} catch { @{ error = [string]$_ } }
}
`
const ONE_SHOT = ANALYSIS + String.raw`
try {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
  Invoke-Analysis $request | ConvertTo-Json -Compress -Depth 8
} catch { @{ error = [string]$_ } | ConvertTo-Json -Compress }
`
const WORKER = ANALYSIS + String.raw`
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $id = $null
  try { $request = $line | ConvertFrom-Json; $id = $request.id; $result = Invoke-Analysis $request } catch { $result = @{ error = [string]$_ } }
  if ($result -isnot [hashtable]) { $result = @{ error = 'Respuesta inesperada del analizador.' } }
  $result['id'] = $id
  [Console]::Out.WriteLine(($result | ConvertTo-Json -Compress -Depth 8))
  [Console]::Out.Flush()
}
`
const encode = (script: string) => Buffer.from(script, 'utf16le').toString('base64')
const MAX_OUTPUT = 4_000_000

export type Analysis = Record<string, unknown>
export interface AnalyzerOptions {
  /** Command names the parser may resolve (anything else is reported unresolved). */
  known: readonly string[]
  /** Total time one analysis may take, queue and start-up included. */
  timeoutMs?: number
  /** One process per command instead of the persistent worker. */
  persistent?: boolean
  /** The worker is replaced after this many requests, this age or this idle time. */
  maxRequests?: number
  maxAgeMs?: number
  idleMs?: number
}

interface Job {
  id: number
  startedAt: number
  worker?: Worker
  sessionId: string
  command: string
  resolve(value: Analysis | undefined): void
  settled: boolean
  sent: boolean
  timer?: NodeJS.Timeout
  flight?: NodeJS.Timeout
  cleanup?: () => void
}
interface Worker { child: ChildProcess; buffer: string; startedAt: number; served: number; dead: boolean }

export function createPowerShellAnalyzer(protection: ExecutionProtection, options: AnalyzerOptions) {
  const timeoutMs = options.timeoutMs ?? 8000
  const persistent = options.persistent ?? true
  const maxRequests = options.maxRequests ?? 300
  const maxAgeMs = options.maxAgeMs ?? 10 * 60_000
  const idleMs = options.idleMs ?? 2 * 60_000
  const encodedWorker = encode(WORKER)
  const encodedOneShot = encode(ONE_SHOT)
  const queue: Job[] = []
  let current: Job | undefined
  let worker: Worker | undefined
  let idleTimer: NodeJS.Timeout | undefined
  let closed = false
  let nextId = 1
  const counters = { spawned: 0, served: 0, fallbacks: 0, recycled: 0 }
  const oneShots = new Map<ChildProcess, string>()

  const spawnShell = (encoded: string) => {
    const { shell } = getPowerShellConfig()
    return spawn(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: toolEnvironment(process.env, protection),
    })
  }
  const request = (job: Job) => JSON.stringify({ id: job.id, command: Buffer.from(job.command, 'utf8').toString('base64'), known: options.known }) + '\n'
  const settle = (job: Job, value: Analysis | undefined) => {
    if (job.settled) return
    job.settled = true
    clearTimeout(job.timer); job.cleanup?.()
    const index = queue.indexOf(job); if (index >= 0) queue.splice(index, 1)
    job.resolve(value)
  }
  const valid = (value: unknown): value is Analysis => !!value && typeof value === 'object' && !('error' in (value as object))

  /** One process, one command: the original behaviour, kept as the fallback and for the equivalence tests. */
  function oneShot(job: Job, remainingMs: number): Promise<Analysis | undefined> {
    return new Promise(resolve => {
      let child: ChildProcess
      try { child = spawnShell(encodedOneShot) } catch { resolve(undefined); return }
      oneShots.set(child, job.sessionId)
      let output = ''; let done = false
      const finish = (value: Analysis | undefined) => {
        if (done) return
        done = true; clearTimeout(timer); oneShots.delete(child)
        if (child.exitCode === null) child.kill()
        resolve(value)
      }
      const timer = setTimeout(() => finish(undefined), Math.max(1, remainingMs))
      child.stdout!.setEncoding('utf8')
      child.stdout!.on('data', chunk => { output += chunk; if (output.length > MAX_OUTPUT) finish(undefined) })
      child.once('error', () => finish(undefined))
      child.once('close', () => { try { const value = JSON.parse(output.trim().split(/\r?\n/).at(-1) ?? ''); finish(valid(value) ? value : undefined) } catch { finish(undefined) } })
      child.stdin!.on('error', () => finish(undefined))
      child.stdin!.end(request(job))
    })
  }

  function retire(target: Worker | undefined, kill: boolean) {
    if (!target || target.dead) return
    target.dead = true
    if (worker === target) worker = undefined
    try { if (kill) target.child.kill(); else target.child.stdin?.end() } catch { /* already gone */ }
  }

  function startWorker(): Worker | undefined {
    let child: ChildProcess
    try { child = spawnShell(encodedWorker) } catch { return undefined }
    const started: Worker = { child, buffer: '', startedAt: Date.now(), served: 0, dead: false }
    counters.spawned++
    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', chunk => {
      started.buffer += chunk
      if (started.buffer.length > MAX_OUTPUT) { failWorker(started, false); return }
      for (let end = started.buffer.indexOf('\n'); end >= 0; end = started.buffer.indexOf('\n')) {
        const line = started.buffer.slice(0, end).trim(); started.buffer = started.buffer.slice(end + 1)
        if (line) answer(started, line)
      }
    })
    child.stdin!.on('error', () => failWorker(started, true))
    child.once('error', () => failWorker(started, true))
    child.once('close', () => failWorker(started, true))
    return started
  }

  /** A worker that died, spoke nonsense or overran. The command it was running is retried once in its own process, unless the cause was a timeout. */
  function failWorker(target: Worker, mayRetry: boolean) {
    retire(target, true)
    const job = current
    if (!job || job.worker !== target) { pump(); return }
    clearTimeout(job.flight); current = undefined
    if (job.settled || !mayRetry || closed) { settle(job, undefined); pump(); return }
    counters.fallbacks++
    void oneShot(job, timeoutMs - (Date.now() - job.startedAt)).then(value => settle(job, value))
    pump()
  }

  function answer(from: Worker, line: string) {
    const job = current
    if (!job || from !== worker) return
    let value: unknown
    try { value = JSON.parse(line) } catch { failWorker(from, false); return }
    if (!value || typeof value !== 'object' || (value as { id?: unknown }).id !== job.id) { failWorker(from, false); return }
    clearTimeout(job.flight); current = undefined
    from.served++; counters.served++
    const { id: _id, ...rest } = value as Analysis
    settle(job, valid(rest) ? rest : undefined)
    pump()
  }

  function pump() {
    if (closed || current) return
    const job = queue.shift()
    if (!job) { armIdle(); return }
    clearTimeout(idleTimer)
    if (job.settled) { pump(); return }
    if (!persistent) {
      current = job; job.sent = true
      void oneShot(job, timeoutMs).then(value => { current = undefined; settle(job, value); pump() })
      return
    }
    if (worker && (worker.served >= maxRequests || Date.now() - worker.startedAt >= maxAgeMs)) { counters.recycled++; retire(worker, false) }
    worker ??= startWorker()
    if (!worker) { current = job; job.sent = true; counters.fallbacks++; void oneShot(job, timeoutMs).then(value => { current = undefined; settle(job, value); pump() }); return }
    current = job; job.sent = true; job.worker = worker
    const sending = worker
    // If no answer comes in time the process is replaced: its state is unknown and the next command must not wait behind it.
    job.flight = setTimeout(() => failWorker(sending, false), timeoutMs)
    try { sending.child.stdin!.write(request(job)) } catch { failWorker(sending, true) }
  }

  function armIdle() {
    clearTimeout(idleTimer)
    if (!worker) return
    idleTimer = setTimeout(() => { if (!current && !queue.length) retire(worker, false) }, idleMs)
    idleTimer.unref?.()
  }

  return {
    parse(command: string, sessionId: string, signal?: AbortSignal): Promise<Analysis | undefined> {
      if (process.platform !== 'win32' || closed || signal?.aborted) return Promise.resolve(undefined)
      return new Promise(resolve => {
        const job: Job = { id: nextId++, startedAt: Date.now(), sessionId, command, resolve, settled: false, sent: false }
        job.timer = setTimeout(() => {
          const running = current === job
          settle(job, undefined)
          // A job that ran out of time while the worker held it leaves the worker in an unknown state.
          if (running && worker) failWorker(worker, false)
        }, timeoutMs)
        const abort = () => settle(job, undefined)
        signal?.addEventListener('abort', abort, { once: true })
        job.cleanup = () => signal?.removeEventListener('abort', abort)
        queue.push(job)
        pump()
      })
    },
    /** Starts the worker ahead of the first command, so that command does not pay for the start-up. */
    warm() { if (persistent && !closed && !worker && process.platform === 'win32') worker = startWorker() },
    /** The analyses a session asked for stop mattering; the process itself serves the others. */
    close(sessionId: string) { for (const job of [...queue, ...(current ? [current] : [])]) if (job.sessionId === sessionId) settle(job, undefined) },
    shutdown() {
      closed = true
      clearTimeout(idleTimer)
      for (const job of [...queue, ...(current ? [current] : [])]) settle(job, undefined)
      retire(worker, true)
      for (const child of oneShots.keys()) child.kill()
    },
    stats: () => ({ ...counters, pid: worker && !worker.dead ? worker.child.pid : undefined }),
  }
}
