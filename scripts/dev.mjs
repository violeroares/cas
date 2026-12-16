import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import './build-main.mjs'
const server = await createServer(); await server.listen()
const url = server.resolvedUrls.local[0]
const electron = (await import('electron')).default
const p = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } })
p.on('exit', async () => { await server.close(); process.exit(0) })
