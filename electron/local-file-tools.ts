import type { FilePreview } from '../src/chat-contract'
import { diffCounts, diffRows, newContent } from '../src/file-change'
import { diffSides, exposesSecret, holdsSecret, patchSides, textSides } from './secret-view'
import { closeSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, writeFileSync, type BigIntStats } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createEditTool, createFindTool, createLsTool, createReadTool, createWriteTool, detectSupportedImageMimeTypeFromFile, generateDiffString } from '@earendil-works/pi-coding-agent'
import { folderIdentity } from './folder-identity'
import { scopedPathComponents } from './restricted-file-tools'
import type { WorkspaceFolderScope } from './workspaces'
import { fileShield, type FileShield } from './effective-scopes'
import { redactText, redactToolResult, type ExecutionProtection } from './execution-protection'
import { SecurityRejection } from './security-rejection'

const notAdmitted = 'Ruta no admitida: enlace, identidad modificada o tipo de archivo no permitido.'
const unsafe = () => new SecurityRejection(notAdmitted)
/** A folder where a file was expected, or the reverse: the operation failed, nothing was restricted. */
const wrongType = () => new Error(notAdmitted)
const reserved = () => new SecurityRejection('Ruta reservada por CAS.')
const readonlyEntry = () => new SecurityRejection('Este archivo es de solo lectura para las herramientas de archivos.')
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const maxReadBytes = 64 * 1024 * 1024
const rewrittenSpaces = /[\u00a0\u2000-\u200a\u202f\u205f\u3000]/
// Pi 1.10.0 already ships this matcher for its resource discovery. Its public find adapter
// delegates globbing entirely to the host, so reuse Pi's installed matcher, without fd or new deps.
const gitignore = createRequire(import.meta.resolve('@earendil-works/pi-coding-agent'))('ignore') as typeof import('ignore')
type IgnoreRules = { directory: string; matcher: ReturnType<typeof gitignore> }

/** Preventive checks for Local trusted only. Node path operations are not an OS sandbox. */
function inspectPath(scope: WorkspaceFolderScope, target: string, allowMissing = false): BigIntStats | undefined {
  const parts = scopedPathComponents(scope.root.path, target)
  let current = scope.root.path
  let stats = lstatSync(current, { bigint: true })
  if (!stats.isDirectory() || folderIdentity(stats) !== scope.root.identity || realpathSync(current) !== current) throw unsafe()
  for (const part of parts) {
    current = path.join(current, part)
    try { stats = lstatSync(current, { bigint: true }) }
    catch (error) { if (allowMissing && missing(error)) return; throw error }
    if (stats.isSymbolicLink() || (!stats.isDirectory() && !stats.isFile()) || stats.ino === 0n ||
        (stats.isFile() && stats.nlink !== 1n) || realpathSync(current) !== current) throw unsafe()
  }
  return stats
}

/** Main-only factory. No IPC endpoint or agent registration is added at this stage. */
const maxPreviewBytes = 1_000_000
/** The lines a partial read returned, counted on the file it read: never past its end, nor past what Pi cut. */
function readRange(file: Buffer, args: { offset?: number; limit?: number }, details: unknown): [number, number] | undefined {
  const text = file.toString('utf8')
  const total = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  const from = Math.max(1, args.offset ?? 1)
  const truncation = (details as { truncation?: { truncated?: boolean; outputLines?: number } } | undefined)?.truncation
  const count = truncation?.truncated ? truncation.outputLines ?? 0 : args.limit ?? total
  const to = Math.min(total, from + count - 1)
  return to >= from ? [from, to] : undefined
}

export function createLocalFileTools(scopes: readonly WorkspaceFolderScope[], protection: ExecutionProtection, shield: FileShield = fileShield()) {
  if (!scopes.length) throw new Error('No hay carpetas autorizadas.')
  const cwd = scopes[0].root.path
  const roots = [...scopes].sort((a, b) => b.root.path.length - a.root.path.length)

  function resolve(input: string) {
    // Reject forms Pi would rewrite (including shell aliases and Unicode spaces) before its resolver runs.
    if (/^[~@]|^file:/i.test(input) || rewrittenSpaces.test(input)) throw unsafe()
    const absolute = path.isAbsolute(input) ? input : path.join(cwd, ...scopedPathComponents(cwd, input))
    const normalized = process.platform === 'win32' ? absolute.replace(/\//g, '\\') : absolute
    const scope = roots.find(({ root }) => normalized === root.path || normalized.startsWith(root.path.endsWith(path.sep) ? root.path : root.path + path.sep))
    if (!scope) throw new SecurityRejection('Ruta fuera de las carpetas autorizadas.')
    const target = path.join(scope.root.path, ...scopedPathComponents(scope.root.path, normalized))
    if (rewrittenSpaces.test(target)) throw unsafe()
    protection.assertPath(target)
    // `.cas/worktrees` holds other sessions' worktrees; only a session's own worktree is reachable (E4.4.3).
    if (shield.blocked(target)) throw reserved()
    return { scope, target }
  }

  // Which calls ended at a restriction. Noted where it happens: Pi may wrap the error in one of its own.
  const rejections = new Set<string>()
  const verify = (scope: WorkspaceFolderScope) => scope.verify().catch(error => { throw new SecurityRejection(error instanceof Error ? error.message : String(error)) })
  function noting<T extends object>(call: string, operations: T): T {
    return Object.fromEntries(Object.entries(operations).map(([name, value]) => [name, typeof value !== 'function' ? noting(call, value as object)
      : async (...args: unknown[]) => {
        try { return await (value as (...args: unknown[]) => unknown)(...args) }
        catch (error) { if (error instanceof SecurityRejection) rejections.add(call); throw error }
      }])) as T
  }

  async function protectedResult<T>(execute: (secrets: readonly string[]) => Promise<T>): Promise<T> {
    const secrets = await protection.secrets().catch(() => { throw new Error('No se pudo preparar la protección de credenciales.') })
    try { return redactToolResult(await execute(secrets), secrets) }
    catch (error) { throw new Error(redactText(error instanceof Error ? error.message : String(error), secrets)) }
  }

  function operations(signal?: AbortSignal) {
    const active = () => signal?.throwIfAborted()
    const check = async (input: string, allowMissing = false) => {
      active()
      const { scope, target } = resolve(input)
      await verify(scope)
      active()
      return { scope, target, stats: inspectPath(scope, target, allowMissing) }
    }
    const access = async (input: string) => {
      const { stats } = await check(input)
      if (!stats?.isFile()) throw wrongType()
    }
    const readFile = async (input: string) => {
      const { scope, target, stats } = await check(input)
      if (!stats?.isFile() || stats.size > BigInt(maxReadBytes)) throw new Error('Archivo no admitido o superior a 64 MiB.')
      const fd = openSync(target, 'r')
      try {
        const opened = fstatSync(fd, { bigint: true })
        if (!opened.isFile() || opened.nlink !== 1n || opened.size > BigInt(maxReadBytes) || folderIdentity(opened) !== folderIdentity(stats)) throw unsafe()
        const bytes = Buffer.alloc(Number(opened.size))
        let offset = 0
        while (offset < bytes.length) {
          const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
          if (!count) break
          offset += count
        }
        await verify(scope)
        active()
        if (folderIdentity(inspectPath(scope, target)!) !== folderIdentity(opened) || fstatSync(fd, { bigint: true }).nlink !== 1n) throw unsafe()
        return bytes.subarray(0, offset)
      } finally { closeSync(fd) }
    }
    /** `replaced` receives what the file held, read from the very object that is about to be overwritten. */
    const writeFile = async (input: string, content: string, replaced?: (before: Buffer) => void) => {
      const { scope, target, stats } = await check(input, true)
      if (shield.protectedForWrite(target)) throw readonlyEntry()
      if (stats && !stats.isFile()) throw wrongType()
      // Never truncate before verifying the opened object's identity and link count.
      const fd = openSync(target, stats ? 'r+' : 'wx')
      try {
        const opened = fstatSync(fd, { bigint: true })
        if (!opened.isFile() || opened.nlink !== 1n || (stats && folderIdentity(stats) !== folderIdentity(opened))) throw unsafe()
        await verify(scope)
        active()
        if (folderIdentity(inspectPath(scope, target)!) !== folderIdentity(opened) || fstatSync(fd, { bigint: true }).nlink !== 1n) throw unsafe()
        if (stats && replaced && opened.size <= BigInt(maxPreviewBytes)) {
          const before = Buffer.alloc(Number(opened.size))
          let offset = 0
          // Positioned reads: they leave the file position where the write expects it.
          while (offset < before.length) {
            const count = readSync(fd, before, offset, before.length - offset, offset)
            if (!count) break
            offset += count
          }
          replaced(before.subarray(0, offset))
        }
        ftruncateSync(fd, 0)
        writeFileSync(fd, content, 'utf8')
      } finally { closeSync(fd) }
    }
    const mkdir = async (input: string) => {
      const { scope, target } = resolve(input)
      if (shield.protectedForWrite(target)) throw readonlyEntry()
      let current = scope.root.path
      for (const part of scopedPathComponents(scope.root.path, target)) {
        current = path.join(current, part)
        const { stats } = await check(current, true)
        if (!stats) mkdirSync(current)
        else if (!stats.isDirectory()) throw wrongType()
      }
    }
    const exists = async (input: string) => !!(await check(input, true)).stats
    const stat = async (input: string) => (await check(input)).stats!
    const readdir = async (input: string) => {
      const { target, stats } = await check(input)
      if (!stats?.isDirectory()) throw wrongType()
      return readdirSync(target).filter(name => !protection.protectedPath(path.join(target, name)) && !shield.blocked(path.join(target, name)))
    }
    const detectImageMimeType = async (input: string) => {
      const { scope, target, stats } = await check(input)
      if (!stats?.isFile()) throw wrongType()
      const mime = await detectSupportedImageMimeTypeFromFile(target)
      await verify(scope)
      active()
      if (folderIdentity(inspectPath(scope, target)!) !== folderIdentity(stats)) throw unsafe()
      return mime
    }
    const glob = async (pattern: string, directory: string, { ignore, limit }: { ignore: string[]; limit: number }) => {
      const normalized = pattern.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      if (!normalized || normalized.length > 1024 || normalized.startsWith('/') || /[:\x00-\x1f]/.test(normalized) || normalized.split('/').includes('..')) throw unsafe()
      const { target, scope, stats } = await check(directory)
      if (!stats?.isDirectory()) throw wrongType()
      const extend = async (dir: string, inherited: readonly IgnoreRules[], names: string[]) => {
        const rules = names.includes('.git') ? [] : [...inherited]
        if (names.includes('.gitignore')) {
          const content = await readFile(path.join(dir, '.gitignore'))
          rules.push({ directory: dir, matcher: gitignore({ ignorecase: process.platform === 'win32' }).add(content.toString('utf8')) })
        }
        return rules
      }
      const ignored = (candidate: string, isDirectory: boolean, rules: readonly IgnoreRules[]) => {
        let excluded = false
        for (const rule of rules) {
          const relative = path.relative(rule.directory, candidate).split(path.sep).join('/') + (isDirectory ? '/' : '')
          const match = rule.matcher.test(relative)
          if (match.ignored) excluded = true
          else if (match.unignored) excluded = false
        }
        return excluded
      }
      // Scope-bound ancestry only; never inspect ignore files above the selected root.
      let inherited: IgnoreRules[] = []
      let ancestor = scope.root.path
      for (const part of scopedPathComponents(scope.root.path, target)) {
        inherited = await extend(ancestor, inherited, await readdir(ancestor))
        ancestor = path.join(ancestor, part)
        if (ignored(ancestor, true, inherited)) return []
      }
      const results: string[] = []
      const pending = [{ directory: target, rules: inherited }]
      while (pending.length && results.length < limit) {
        const entry = pending.pop()!
        const dir = entry.directory
        const names = await readdir(dir)
        const rules = await extend(dir, entry.rules, names)
        for (const name of names) {
          const candidate = path.join(dir, name)
          const relative = path.relative(target, candidate).split(path.sep).join('/')
          if (name === '.git' || name === 'node_modules' || shield.blocked(candidate) || ignore.some(rule => path.posix.matchesGlob(relative, rule))) continue
          // Skip links without following them; all other failures propagate.
          await check(dir)
          const metadata = lstatSync(candidate, { bigint: true })
          if (metadata.isSymbolicLink() || (metadata.isFile() && metadata.nlink !== 1n)) continue
          const info = await stat(candidate)
          if (ignored(candidate, info.isDirectory(), rules)) continue
          if (path.posix.matchesGlob(normalized.includes('/') ? relative : name, normalized)) results.push(relative + (info.isDirectory() ? '/' : ''))
          if (results.length >= limit) break
          if (info.isDirectory()) pending.push({ directory: candidate, rules })
        }
      }
      return results
    }
    return { check, read: { access, readFile, detectImageMimeType }, edit: { access, readFile, writeFile }, write: { mkdir, writeFile }, ls: { exists, stat, readdir }, find: { exists, glob } }
  }

  // Wrap native tools before Pi can probe or normalize a path; discard caller cwd overrides.
  const read = createReadTool(cwd), write = createWriteTool(cwd), edit = createEditTool(cwd), ls = createLsTool(cwd), find = createFindTool(cwd)
  /**
   * What an authorization card shows for a `write` or an `edit`: the same path checks and secret redaction as the tools, and Pi's own edit and diff
   * logic, without writing anything. Undefined when it cannot be computed; the tool then reports its own error if it runs.
   */
  async function preview(tool: 'write' | 'edit', args: unknown, signal?: AbortSignal): Promise<FilePreview | undefined> {
    try {
      return await protectedResult(async secrets => {
        const input = args as { path: string; content?: unknown }
        const ops = operations(signal)
        const { target, stats } = await ops.check(input.path, tool === 'write')
        // Reserved data is never read for a preview: the write itself is refused.
        if (shield.protectedForWrite(target) || stats && stats.size > BigInt(maxPreviewBytes)) return undefined
        let diff: string, patch = ''
        if (tool === 'write') {
          if (typeof input.content !== 'string' || input.content.length > maxPreviewBytes) return undefined
          const before = stats ? (await ops.read.readFile(target)).toString('utf8') : ''
          diff = generateDiffString(before.replace(/\r\n/g, '\n'), input.content.replace(/\r\n/g, '\n')).diff
        } else {
          const dry = createEditTool(cwd, { operations: { access: ops.edit.access, readFile: ops.edit.readFile, writeFile: async () => {} } })
          const result = await dry.execute('preview', { ...(args as Parameters<typeof edit.execute>[1]), path: target }, signal)
          diff = result.details?.diff ?? ''
          patch = result.details?.patch ?? ''
        }
        const shown = [...diffSides(diff), ...patchSides(patch), ...textSides(newContent(tool, args) ?? '')]
        return exposesSecret(shown, secrets) ? { path: target, rows: [], omitted: true } : { path: target, ...diffRows(diff) }
      })
    } catch { return undefined }
  }

  /** The operations of one call of one tool. */
  const forCall = (call: string, signal?: AbortSignal) => { rejections.delete(call); return noting(call, operations(signal)) }

  return { cwd, preview, rejected: (call: string) => rejections.has(call), tools: [
    { ...read, async execute(id: string, args: Parameters<typeof read.execute>[1], signal?: AbortSignal) {
      return protectedResult(async () => {
        const ops = forCall(id, signal)
        const { target } = await ops.check(args.path)
        await ops.read.access(target)
        let read: Buffer | undefined
        const result = await createReadTool(cwd, { operations: { ...ops.read, readFile: async (file: string) => read = await ops.read.readFile(file) } }).execute(id, { ...args, path: target }, signal)
        await ops.check(target)
        const range = read && (args.offset !== undefined || args.limit !== undefined) && !result.content.some(block => block.type === 'image')
          ? readRange(read, args, result.details) : undefined
        return range ? { ...result, details: { ...result.details, range } } : result
      })
    } },
    { ...write, async execute(id: string, args: Parameters<typeof write.execute>[1], signal?: AbortSignal) {
      return protectedResult(async secrets => {
        const ops = forCall(id, signal)
        const { target, stats } = await ops.check(args.path, true)
        let before: Buffer | undefined
        const result = await createWriteTool(cwd, { operations: { ...ops.write, writeFile: (file: string, content: string) => ops.write.writeFile(file, content, bytes => before = bytes) } })
          .execute(id, { ...args, path: target }, signal)
        // Only here is it known whether the file was there before, and what it held: Pi keeps neither. Its session is
        // where they stay. Lines are counted on the real texts; what is kept is compared after redacting them.
        const unix = (text: string) => text.replace(/\r\n/g, '\n'), clean = (text: string) => redactText(unix(text), secrets)
        const held = before && !before.includes(0) && args.content.length <= maxPreviewBytes ? before.toString('utf8') : undefined
        const real = held === undefined ? undefined : generateDiffString(unix(held), unix(args.content)).diff
        const omitted = holdsSecret([...textSides(args.content), ...diffSides(real ?? '')], secrets)
        return { ...result, details: { created: !stats, path: target, ...(real === undefined ? {} : diffCounts(real)),
          ...(omitted ? { omitted } : held === undefined ? {} : { diff: generateDiffString(clean(held), clean(args.content)).diff }) } as never }
      })
    } },
    { ...edit, async execute(id: string, args: Parameters<typeof edit.execute>[1], signal?: AbortSignal) {
      return protectedResult(async secrets => {
        const ops = forCall(id, signal)
        const { target } = await ops.check(args.path)
        const result = await createEditTool(cwd, { operations: ops.edit }).execute(id, { ...args, path: target }, signal)
        // Pi has already made the change: only what would be kept of it is decided here.
        const { diff, patch } = result.details!
        const shown = [...diffSides(diff), ...patchSides(patch), ...textSides(newContent('edit', args) ?? '')]
        if (!holdsSecret(shown, secrets)) return { ...result, details: { ...result.details!, path: target } }
        return { ...result, details: { path: target, omitted: true, ...diffCounts(diff) } as never }
      })
    } },
    { ...ls, async execute(id: string, args: Parameters<typeof ls.execute>[1], signal?: AbortSignal) {
      return protectedResult(async () => {
        const ops = forCall(id, signal)
        const { target } = await ops.check(args.path ?? '.')
        const result = await createLsTool(cwd, { operations: ops.ls }).execute(id, { ...args, path: target }, signal)
        await ops.check(target)
        return result
      })
    } },
    { ...find, description: 'Search files by glob in the selected folder. Respects .gitignore; skips links, .git and node_modules.', async execute(id: string, args: Parameters<typeof find.execute>[1], signal?: AbortSignal) {
      return protectedResult(async () => {
        const ops = forCall(id, signal)
        const { target } = await ops.check(args.path ?? '.')
        const result = await createFindTool(cwd, { operations: ops.find }).execute(id, { ...args, path: target }, signal)
        await ops.check(target)
        return result
      })
    } },
  ] as const }
}
