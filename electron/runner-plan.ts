import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

/**
 * Permisos 2.4: what a test or build command is, as far as it can be verified, and a fingerprint of the files that define what it runs.
 *
 * A test or build command executes project code. Nothing here can prove that code is safe, and a fingerprint does not either: it only detects that the
 * DEFINITION of the run (the runner executable, its arguments, the package scripts it will execute, the configuration, the lockfile, the installed-dependencies
 * record and the environment that changes how it behaves) is not the one a user authorized. The source code under test is not covered, and the user who
 * authorizes a run accepts that. A plan that cannot be verified is a `problem`, and a command with a problem is never covered by a grant: it asks.
 */
export interface RunnerForm { name: string; args: string[]; executable: string }
export interface PlanContext {
  /** Effective working directory and roots of the session. */
  cwd: string
  roots: readonly string[]
  reserved(target: string): boolean
  /** The environment the command would receive. */
  env: NodeJS.ProcessEnv
}
/** `routine`: a test, build or check by its name and arguments, which "Automático" runs on the plan alone; anything else needs the user or an explicit grant. */
export interface RunPlan { ok: true; routine: boolean; signature: string; fingerprint: string; files: Array<{ path: string; sha256: string }> }
export type RunPlanResult = RunPlan | { ok: false; reason: string }

const MAX_FILE = 2_000_000
const MAX_SCRIPT = 2000
const MAX_PASSTHROUGH = 20
const SCRIPT_NAME = /^[A-Za-z0-9:_.-]{1,60}$/
const ROUTINE_SCRIPT = /^(?:test|tests|build|lint|typecheck|type-check|check|verify|validate|compile)(?::[A-Za-z0-9_.-]+)*$/i
/** A variant of a routine name that does something else: it does not end, or it sends something out. */
const NOT_ROUTINE = /(?:^|[:_.-])(?:watch|serve|dev|start|deploy|publish|release|push|upload)(?:$|[:_.-])/i
const ESCAPING_VALUE = /=(?:[A-Za-z]:|[\\/]|~)|\.\.|^--?watch/i
const TOKEN = /^[A-Za-z0-9._/\\:=@%,+-]{1,200}$/
const key = (value: string) => { const resolved = path.resolve(value); return process.platform === 'win32' ? resolved.toLowerCase() : resolved }
const inside = (target: string, root: string) => { const relative = path.relative(key(root), key(target)); return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative)) }
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const fail = (reason: string): RunPlanResult => ({ ok: false, reason })

/** Environment variables that change what a runner loads or where it runs it from. Present, they make the run unverifiable. */
const RISKY_ENV = /^(?:NODE_OPTIONS|NODE_PATH|NODE_EXTRA_CA_CERTS|NPM_CONFIG_(?:SCRIPT_SHELL|NODE_OPTIONS|IGNORE_SCRIPTS|PREFIX|USERCONFIG|GLOBALCONFIG|CACHE|REGISTRY|ONLINE|OFFLINE)|PYTHONSTARTUP|PYTHONPATH|PYTEST_PLUGINS|PYTEST_ADDOPTS|TS_NODE_.*|COREPACK_.*|BASH_ENV|ENV)$/i
/** Script text that reaches the network, installs, publishes, or runs Git or another program from the network or elsewhere: never covered by a grant. */
const RISKY_SCRIPT = /(?:\bnpx\b|\bnpm\s+(?:i|install|ci|add|publish|exec|x|login|adduser|unpublish)\b|\bpnpm\s+(?:i|install|add|publish|dlx|exec)\b|\byarn\s+(?:add|install|publish|dlx)\b|\bcurl\b|\bwget\b|invoke-webrequest|invoke-restmethod|\biwr\b|\birm\b|https?:\/\/|\bssh\b|\bscp\b|\bgit\s|\bsudo\b|start-process|invoke-expression|\biex\b|\bpowershell\b|\bpwsh\b|\bcmd(?:\.exe)?\s+\/c\b|\bnode\s+-e\b.*\bchild_process\b|\bcurl\.exe\b|\bbash\b|\bsh\s+-c\b|\bdeploy\b|\bdocker\s+push\b|\bkubectl\b|\bterraform\b)/i
/** Deletion that leaves the project: `..`, an absolute path or the home directory after a delete command. */
const OUTSIDE_DELETE = /(?:\brm\b|\brimraf\b|\bdel\b|\berase\b|\brmdir\b|\brd\b|remove-item)[^&|;\n]*?(?:\.\.|\s[A-Za-z]:[\\/]|\s[\\/]|~|\$)/i

async function plainFile(target: string, ctx: PlanContext): Promise<{ data: Buffer } | string> {
  if (!ctx.roots.some(root => inside(target, root))) return `${path.basename(target)} está fuera del entorno.`
  if (ctx.reserved(target)) return `${path.basename(target)} es una ruta reservada.`
  const info = await lstat(target)
  if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1) return `${path.basename(target)} no es un archivo regular con un único enlace.`
  if (info.size > MAX_FILE) return `${path.basename(target)} es demasiado grande para verificarlo.`
  return { data: await readFile(target) }
}

const CONFIG_NAME = /^(?:tsconfig[\w.-]*\.json|jsconfig\.json|(?:vite|vitest|jest|babel|webpack|rollup|playwright|karma|tsup|esbuild|eslint|prettier|postcss|tailwind|next|nuxt|svelte|astro)\.config\.[cm]?[jt]s|\.babelrc(?:\.[\w]+)?|\.eslintrc(?:\.[\w]+)?|\.mocharc(?:\.[\w]+)?|\.nycrc(?:\.[\w]+)?|\.swcrc|\.npmrc|\.nvmrc|\.node-version|\.tool-versions)$/i
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock']

/** Package manager forms: `npm test`, `npm run <script>`, optionally with `--silent`/`--if-present` and pass-through arguments after `--`. */
function packageForm(name: string, args: readonly string[]): { script: string; flags: string[]; pass: string[]; label: string } | string {
  const [sub, ...rest] = args
  const flags: string[] = []
  const pass: string[] = []
  let script: string | undefined
  let index = 0
  const direct = sub === 'test' || sub === 't' || sub === 'tst'
  const viaRun = sub === 'run' || sub === 'run-script'
  if (!direct && !viaRun) return `${name} ${sub ?? ''}: solo se reconoce test y run <script>.`
  if (direct) script = 'test'
  for (; index < rest.length; index++) {
    const item = rest[index]!
    if (item === '--') { pass.push(...rest.slice(index + 1)); break }
    if (item === '--silent' || item === '-s' || item === '--if-present') { flags.push(item); continue }
    if (item.startsWith('-')) return `La opción ${item.slice(0, 40)} cambia el entorno de ejecución y no se verifica.`
    if (viaRun && script === undefined) { script = item; continue }
    return 'Argumentos no reconocidos.'
  }
  if (!script || !SCRIPT_NAME.test(script)) return 'Falta el nombre del script, o no es válido.'
  if (pass.length > MAX_PASSTHROUGH || pass.some(item => !TOKEN.test(item) || /^\.\.?[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)|^[A-Za-z]:|^[\\/]/.test(item) && !/^--?[\w-]+(?:=|$)/.test(item))) return 'Los argumentos para el script no son verificables.'
  return { script, flags, pass, label: viaRun ? 'run' : 'test' }
}

interface Pkg { scripts?: Record<string, unknown>; workspaces?: unknown; [key: string]: unknown }

/** The script, its pre/post hooks and the scripts they call (same package, bounded depth), or the reason that cannot be verified. */
function collectScripts(pkg: Pkg, root: string): Array<[string, string]> | string {
  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts as Record<string, unknown> : {}
  const seen = new Map<string, string>()
  const visit = (name: string, depth: number): string | undefined => {
    if (seen.has(name)) return undefined
    const text = scripts[name]
    if (typeof text !== 'string' || !text.trim()) return `El script «${name}» no existe.`
    if (text.length > MAX_SCRIPT) return `El script «${name}» es demasiado largo.`
    if (depth > 3) return 'Demasiados scripts anidados.'
    if (RISKY_SCRIPT.test(text)) return `El script «${name}» incluye red, instalaciones, publicación, Git o ejecución de otros intérpretes.`
    if (OUTSIDE_DELETE.test(text)) return `El script «${name}» borra fuera del proyecto o con variables.`
    seen.set(name, text)
    for (const call of text.matchAll(/\b(?:npm|pnpm|yarn)\s+(?:run(?:-script)?\s+)?([A-Za-z0-9:_.-]+)/g)) {
      if (['install', 'i', 'ci', 'add', 'publish', 'exec', 'x'].includes(call[1]!)) continue
      const nested = visit(call[1]!, depth + 1)
      if (nested) return nested
    }
    for (const hook of ['pre' + name, 'post' + name]) if (typeof scripts[hook] === 'string') { const problem = visit(hook, depth + 1); if (problem) return problem }
    return undefined
  }
  void root
  const problem = visit(root, 0)
  return problem ?? [...seen.entries()].sort(([a], [b]) => a.localeCompare(b))
}

async function planPackage(form: RunnerForm, ctx: PlanContext): Promise<RunPlanResult> {
  const parsed = packageForm(form.name, form.args)
  if (typeof parsed === 'string') return fail(parsed)
  const files: Array<{ path: string; sha256: string }> = []
  const record = (target: string, data: Buffer | string) => files.push({ path: path.relative(ctx.cwd, target).split(path.sep).join('/') || path.basename(target), sha256: sha(data) })
  const pkgPath = path.join(ctx.cwd, 'package.json')
  let manifest: { data: Buffer } | string
  try { manifest = await plainFile(pkgPath, ctx) } catch { return fail('No hay package.json en la carpeta de trabajo.') }
  if (typeof manifest === 'string') return fail(manifest)
  let pkg: Pkg
  try { pkg = JSON.parse(manifest.data.toString('utf8')) as Pkg } catch { return fail('package.json no es un JSON válido.') }
  if (!pkg || typeof pkg !== 'object') return fail('package.json no es un objeto.')
  if (pkg.workspaces) return fail('Los workspaces ejecutan scripts de otros paquetes que no se verifican.')
  record(pkgPath, manifest.data)
  const scripts = collectScripts(pkg, parsed.script)
  if (typeof scripts === 'string') return fail(scripts)
  // Lockfile: the dependencies must be pinned, and the record of what is installed (when there is one) is part of the definition.
  let lock: string | undefined
  for (const name of LOCKFILES) {
    try {
      const file = await plainFile(path.join(ctx.cwd, name), ctx)
      if (typeof file === 'string') return fail(file)
      record(path.join(ctx.cwd, name), file.data); lock = name; break
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return fail('No se pudo leer el lockfile.') }
  }
  if (!lock) return fail('No hay lockfile: las dependencias no están fijadas.')
  const installed = path.join(ctx.cwd, 'node_modules', '.package-lock.json')
  try {
    const info = await lstat(installed)
    if (info.isSymbolicLink() || !info.isFile()) return fail('El registro de dependencias instaladas no es un archivo regular.')
    if (info.size <= MAX_FILE * 8) record(installed, await readFile(installed)); else return fail('El registro de dependencias instaladas es demasiado grande.')
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return fail('No se pudo leer el registro de dependencias instaladas.') }
  // Configuration that changes what runs: tool configs, TypeScript config, `.npmrc`. `.npmrc` may not redirect the shell or the registry.
  let names: string[]
  try { names = (await readdir(ctx.cwd)).filter(name => CONFIG_NAME.test(name)).sort() } catch { return fail('No se pudo leer la carpeta de trabajo.') }
  for (const name of names) {
    const file = await plainFile(path.join(ctx.cwd, name), ctx).catch(() => 'No se pudo leer ' + name + '.')
    if (typeof file === 'string') return fail(file)
    if (name.toLowerCase() === '.npmrc' && /^\s*(?:script-shell|shell|node-options|ignore-scripts|prefix|globalconfig|userconfig|cache|registry|@[^:\s]+:registry|\/\/)/im.test(file.data.toString('utf8'))) return fail('.npmrc cambia el intérprete, el registro o la ejecución de scripts.')
    record(path.join(ctx.cwd, name), file.data)
  }
  // Effective environment.
  for (const variable of Object.keys(ctx.env)) if (RISKY_ENV.test(variable)) return fail(`La variable de entorno ${variable} cambia lo que se ejecuta.`)
  // The runner executable itself: outside the project, a regular file, identified by size and modification time (a replacement changes the fingerprint).
  if (ctx.roots.some(root => inside(form.executable, root)) || inside(form.executable, ctx.cwd)) return fail('El ejecutable del runner está dentro del proyecto.')
  let identity: string
  try { const info = await stat(form.executable); if (!info.isFile()) return fail('El ejecutable del runner no es un archivo.'); identity = `${key(form.executable)}|${info.size}|${Math.trunc(info.mtimeMs)}` } catch { return fail('No se pudo verificar el ejecutable del runner.') }
  const signature = [form.name.toLowerCase(), parsed.label, parsed.script, ...parsed.flags, ...(parsed.pass.length ? ['--', ...parsed.pass] : []), '@', path.relative(ctx.roots.find(root => inside(ctx.cwd, root)) ?? ctx.cwd, ctx.cwd).split(path.sep).join('/') || '.'].join(' ')
  const fingerprint = sha(JSON.stringify({ signature, runner: identity, scripts, files }))
  const routine = ROUTINE_SCRIPT.test(parsed.script) && !NOT_ROUTINE.test(parsed.script) && !parsed.pass.some(item => ESCAPING_VALUE.test(item))
  return { ok: true, routine, signature, fingerprint, files }
}

const TS_ALLOWED = new Set(['--noEmit', '--pretty', '--noemit'])

/** `tsc [--noEmit] [-p <config inside the project>]`: its configuration chain is part of the plan. */
async function planTsc(form: RunnerForm, ctx: PlanContext): Promise<RunPlanResult> {
  let project = 'tsconfig.json'
  const flags: string[] = []
  for (let i = 0; i < form.args.length; i++) {
    const item = form.args[i]!
    if (TS_ALLOWED.has(item)) { flags.push(item.toLowerCase() === '--noemit' ? '--noEmit' : item); continue }
    if ((item === '-p' || item === '--project') && form.args[i + 1] && !form.args[i + 1]!.startsWith('-')) { project = form.args[++i]!; continue }
    return fail(`La opción ${item.slice(0, 40)} de tsc no se verifica.`)
  }
  if (/[*?]|^[\\/]|^[A-Za-z]:|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(project)) return fail('El proyecto de tsc debe estar dentro de la carpeta de trabajo.')
  const files: Array<{ path: string; sha256: string }> = []
  const seen = new Set<string>()
  const follow = async (relative: string, depth: number): Promise<string | undefined> => {
    const target = path.resolve(ctx.cwd, relative.endsWith('.json') ? relative : relative + '.json')
    if (seen.has(key(target))) return undefined
    if (depth > 5) return 'La cadena extends de tsconfig es demasiado larga.'
    seen.add(key(target))
    const file = await plainFile(target, ctx).catch(() => 'No se pudo leer ' + path.basename(target) + '.')
    if (typeof file === 'string') return file
    files.push({ path: path.relative(ctx.cwd, target).split(path.sep).join('/'), sha256: sha(file.data) })
    let config: { extends?: unknown }
    try { config = JSON.parse(file.data.toString('utf8').replace(/^\uFEFF/, '').replace(/\/\*[\s\S]*?\*\/|(^|[^:"'])\/\/.*$/gm, '$1')) as { extends?: unknown } } catch { return `${path.basename(target)} no se pudo interpretar.` }
    const parents = typeof config.extends === 'string' ? [config.extends] : Array.isArray(config.extends) ? config.extends : config.extends === undefined ? [] : null
    if (!parents) return 'extends no verificable.'
    for (const parent of parents) {
      if (typeof parent !== 'string' || !/^\.{1,2}[\\/]/.test(parent)) return 'tsconfig extiende una configuración que no es un archivo relativo del proyecto.'
      const problem = await follow(path.relative(ctx.cwd, path.resolve(path.dirname(target), parent)), depth + 1)
      if (problem) return problem
    }
    return undefined
  }
  const problem = await follow(project, 0)
  if (problem) return fail(problem)
  for (const variable of Object.keys(ctx.env)) if (RISKY_ENV.test(variable)) return fail(`La variable de entorno ${variable} cambia lo que se ejecuta.`)
  if (ctx.roots.some(root => inside(form.executable, root)) || inside(form.executable, ctx.cwd)) return fail('El ejecutable del runner está dentro del proyecto.')
  let identity: string
  try { const info = await stat(form.executable); if (!info.isFile()) return fail('El ejecutable del runner no es un archivo.'); identity = `${key(form.executable)}|${info.size}|${Math.trunc(info.mtimeMs)}` } catch { return fail('No se pudo verificar el ejecutable del runner.') }
  const signature = ['tsc', ...flags, '-p', project.split(path.sep).join('/'), '@', path.relative(ctx.roots.find(root => inside(ctx.cwd, root)) ?? ctx.cwd, ctx.cwd).split(path.sep).join('/') || '.'].join(' ')
  return { ok: true, routine: true, signature, fingerprint: sha(JSON.stringify({ signature, runner: identity, files })), files }
}

/** The verifiable plan of a test or build command, or the reason it has none (and therefore only ever runs with the user's authorization). */
export async function planRun(form: RunnerForm, ctx: PlanContext): Promise<RunPlanResult> {
  try {
    if (!path.isAbsolute(form.executable)) return fail('El ejecutable del runner no tiene una ruta absoluta.')
    const name = form.name.toLowerCase()
    if (name === 'npm' || name === 'pnpm' || name === 'yarn') return await planPackage(form, ctx)
    if (name === 'tsc') return await planTsc(form, ctx)
    return fail(`${name}: este runner ejecuta código, configuración o descargas que todavía no se pueden verificar.`)
  } catch { return fail('No se pudo verificar la ejecución.') }
}
