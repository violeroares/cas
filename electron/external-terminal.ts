import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'

type Spawn = (command: string, args: readonly string[], options: SpawnOptions) => ReturnType<typeof nodeSpawn>

/**
 * Opens the user's own terminal (Windows Terminal, else Windows PowerShell) in a directory that Main already resolved and validated. Nothing is built
 * by string concatenation: the executable is an absolute path (never looked up in the directory being opened, where a planted binary could live) and
 * the directory is a separate argument or the working directory. There is no shell, no command and no user input in the arguments.
 */
export function openExternalTerminal(directory: string, options: { spawn?: Spawn; platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; exists?: (file: string) => boolean } = {}): Promise<void> {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  // `wt.exe` is an app-execution alias (a reparse point): stat/exists fail on it, but it is listed in its folder.
  const exists = options.exists ?? ((file: string) => { try { return readdirSync(path.dirname(file)).some(name => name.toLowerCase() === path.basename(file).toLowerCase()) } catch { return false } })
  if (platform !== 'win32') return Promise.reject(new Error('Abrir una terminal solo está disponible en Windows.'))
  if (!path.isAbsolute(directory) || directory.startsWith('-') || /[\u0000-\u001f]/.test(directory)) return Promise.reject(new Error('Ruta de terminal inválida.'))
  const windowsTerminal = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'wt.exe') : undefined
  const powershell = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  // PowerShell is a console program: started with null standard handles it would read end-of-file and exit at once. `start` (through cmd.exe, absolute path) gives it its own console window.
  const comspec = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
  const [command, args] = windowsTerminal && exists(windowsTerminal) ? [windowsTerminal, ['-d', directory]] as const : [comspec, ['/d', '/c', 'start', '', powershell, '-NoLogo', '-NoExit']] as const
  const clean = { ...env }
  delete clean.ELECTRON_RUN_AS_NODE; delete clean.NODE_OPTIONS
  return new Promise((resolve, reject) => {
    let child: ReturnType<typeof nodeSpawn>
    try { child = (options.spawn ?? nodeSpawn)(command, args, { cwd: directory, env: clean, shell: false, stdio: 'ignore', windowsHide: command === comspec }) }
    catch { reject(new Error('No se pudo abrir la terminal.')); return }
    child.once('error', () => reject(new Error('No se pudo abrir la terminal.')))
    child.once('spawn', () => { child.unref(); resolve() })
  })
}
