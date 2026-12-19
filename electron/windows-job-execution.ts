import { spawn } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { PowerShellOperations } from '@earendil-works/pi-coding-agent'

/** The command was handed to the supervisor and CAS never learned how it ended. */
export class UnconfirmedExecution extends Error {}
export const UNCONFIRMED_MESSAGE = 'El supervisor de procesos no confirmó una ejecución completa.'

/** The helper owns the Job Object; the worker owns only Pi's native process operation. */
export const jobPowerShellOperations: PowerShellOperations = {
  async exec(command, cwd, { onData, signal, timeout = 120, env }) {
    signal?.throwIfAborted()
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 2147483.647) throw new Error('Timeout inválido.')
    const request = JSON.stringify({ command, timeout }) + '\n'
    if (Buffer.byteLength(request) > 1024 * 1024) throw new Error('Comando demasiado extenso.')
    const helper = spawn(path.join(import.meta.dirname, 'windows-job-helper.exe'), [String(process.pid), process.execPath,
      path.join(import.meta.dirname, 'pi-process-worker.mjs'), cwd], {
      cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    })
    let cancelled = false, timedOut = false, workerError: string | undefined, exitCode: number | null | undefined
    let force: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      if (cancelled) return
      cancelled = true
      helper.stdin.end()
      // Last resort: the OS closes the helper's sole job handle even on forced termination.
      force = setTimeout(() => helper.kill(), 6000)
    }
    const lines = createInterface({ input: helper.stdout, crlfDelay: Infinity })
    const onLine = (line: string) => {
      try {
        const value = JSON.parse(line)
        if (typeof value.data === 'string') { if (!cancelled) onData(Buffer.from(value.data, 'base64')); return }
        if (typeof value.error === 'string') { workerError = value.error; return }
        if (value.exitCode === null || Number.isInteger(value.exitCode)) { exitCode = value.exitCode; return }
        throw new Error('Evento inválido.')
      } catch { workerError = 'Respuesta inválida del ejecutor de Pi.'; stop() }
    }
    lines.on('line', onLine)
    helper.stderr.resume()
    const closed = new Promise<number | null>((resolve, reject) => {
      helper.once('error', () => reject(new Error('No se pudo iniciar el supervisor de procesos.')))
      helper.once('close', code => resolve(code))
    })
    helper.stdin.on('error', () => { if (!cancelled) { workerError = 'No se pudo enviar el comando a Pi.'; stop() } })
    const timer = setTimeout(() => { timedOut = true; stop() }, timeout * 1000)
    signal?.addEventListener('abort', stop, { once: true })
    try {
      if (signal?.aborted) stop()
      else helper.stdin.write(request)
      const code = await closed
      if (signal?.aborted) throw new Error('aborted')
      if (timedOut) throw new Error(`timeout:${timeout}`)
      if (workerError) throw new UnconfirmedExecution(workerError)
      if (code !== 0 || exitCode === undefined) throw new UnconfirmedExecution(UNCONFIRMED_MESSAGE)
      return { exitCode }
    } finally {
      clearTimeout(timer); clearTimeout(force)
      signal?.removeEventListener('abort', stop)
      lines.close()
      helper.stdin.destroy()
    }
  },
}
