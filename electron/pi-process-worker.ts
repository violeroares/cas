import { writeSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createLocalPowerShellOperations } from '@earendil-works/pi-coding-agent'

// The worker process executes the existing Pi backend. Main retains tool formatting and authorization.
function send(message: unknown) {
  const bytes = Buffer.from(JSON.stringify(message) + '\n')
  for (let offset = 0; offset < bytes.length;) offset += writeSync(1, bytes, offset, bytes.length - offset)
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
try {
  const request = (await lines[Symbol.asyncIterator]().next()).value
  if (typeof request !== 'string') throw new Error('Solicitud de ejecución ausente.')
  const { command, timeout } = JSON.parse(request) as { command: string; timeout?: number }
  if (typeof command !== 'string' || !command || typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0) throw new Error('Solicitud de ejecución inválida.')
  lines.close()
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = await createLocalPowerShellOperations().exec(command, process.cwd(), {
    timeout, env, onData: data => send({ data: data.toString('base64') }),
  })
  send({ exitCode: result.exitCode })
} catch (error) {
  send({ error: error instanceof Error ? error.message : 'Error de ejecución nativa de Pi.' })
} finally {
  lines.close()
}
