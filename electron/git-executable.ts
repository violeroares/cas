import { accessSync, constants, statSync } from 'node:fs'
import path from 'node:path'

/**
 * Absolute path of the Git executable, resolved once from the PATH of the Main process.
 *
 * On Windows a bare `spawn('git', …, { cwd })` can run a `git.exe` that sits in the working folder, so Git is always started by its
 * absolute path. Empty and relative PATH entries and entries inside the process's own working directory are ignored, and only
 * `git.exe` (never `.cmd`, `.bat` or anything that needs a shell) is accepted on Windows. This does not defend against a PATH that
 * is already compromised at system level.
 */
export function resolveGitExecutable(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, cwd: string = process.cwd()): string | undefined {
  const key = Object.keys(env).find(name => name.toLowerCase() === 'path')
  const value = key ? env[key] : undefined
  if (!value) return undefined
  const windows = platform === 'win32'
  const flavor = windows ? path.win32 : path.posix
  const insideCwd = (directory: string) => { const relative = flavor.relative(flavor.resolve(cwd), directory); return !relative || (!relative.startsWith('..') && !flavor.isAbsolute(relative)) }
  for (const raw of value.split(windows ? ';' : ':')) {
    const entry = raw.trim().replace(/^"(.*)"$/, '$1').trim()
    if (!entry || !flavor.isAbsolute(entry)) continue
    const directory = flavor.resolve(entry)
    if (insideCwd(directory)) continue
    const candidate = flavor.join(directory, windows ? 'git.exe' : 'git')
    try {
      if (!statSync(candidate).isFile()) continue
      if (!windows) accessSync(candidate, constants.X_OK)
      return candidate
    } catch { /* Not here. */ }
  }
  return undefined
}
