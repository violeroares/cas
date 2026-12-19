import { lstatSync, readdirSync, realpathSync, type Stats } from 'node:fs'
import path from 'node:path'
import { classifyGitArguments } from './git-read-policy'
import { commitArgumentsProblem } from './git-commit-policy'
import { EXTERNAL_PATTERN } from './operation-commands'
import type { RunnerForm } from './runner-plan'
import { gitArguments, isReadOnlyCommand, type ParsedCommand, type ParsedPowerShell, type ReadOnlyContext } from './powershell-policy'

/**
 * Permisos 2.1: deterministic classification of what a PowerShell command would do, from PowerShell's own syntax tree, the executables the parser
 * resolved, the literal arguments and the real paths. Nothing here asks the model anything, and nothing here is a sandbox: a class says what the
 * command was proven to do, not what the operating system would let it do.
 *
 * In this stage the result is computed and not used to decide anything (permission behaviour is unchanged). Only a proof can put a command in a
 * class that a later stage may run without asking; everything not proven is `U`, and a command that touches reserved integrity data is `P`,
 * which no authorization can turn into permission.
 *
 *  R  verified read-only            E  create or edit files inside the environment      B  delete one file or empty directory
 *  G1 local Git that records work   T  runs project code through a known runner         I  installs dependencies
 *  G2 remote Git or publishing      X  destructive                                      O  outside the environment or the network
 *  U  unknown or not provable       P  reserved (Git metadata, .cas/worktrees, CAS profile): never authorizable
 */
export type OperationClass = 'R' | 'E' | 'B' | 'G1' | 'T' | 'I' | 'G2' | 'X' | 'O' | 'U' | 'P'
const RANK: readonly OperationClass[] = ['R', 'E', 'B', 'G1', 'T', 'I', 'G2', 'X', 'O', 'U', 'P']

export interface OperationEffect { kind: 'write' | 'create' | 'delete' | 'move'; path: string }
/** For a single local Git command that records work (class G1): what it is, so the repository-side checks can look at the real state. */
export interface GitForm { sub: string; args: string[] }
export interface Classification { class: OperationClass; effects: OperationEffect[]; reason: string; git?: GitForm; /** For a single test or build command (class T): the runner, so its plan can be verified. */ runner?: RunnerForm }
export interface OperationScope {
  /** Effective working directory (the worktree directory in a linked session). */
  cwd: string
  /** Effective roots of the session. Paths are only proven inside the environment when they are under one of them. */
  roots: readonly string[]
  /** True for paths nothing may modify: Git metadata, `.cas/worktrees` of other sessions, the CAS profile. */
  reserved(target: string): boolean
  /** Read-only checks of the first delivery (protected paths, same-directory) reused unchanged. */
  readOnly?: ReadOnlyContext & { isProtected?: (value: string) => boolean }
}

const key = (value: string) => { const resolved = path.resolve(value); return process.platform === 'win32' ? resolved.toLowerCase() : resolved }
const inside = (target: string, root: string) => { const relative = path.relative(key(root), key(target)); return relative === '' || (!!relative && !relative.startsWith('..') && !path.isAbsolute(relative)) }
const DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i
const verdict = (cls: OperationClass, reason: string, effects: OperationEffect[] = []): Classification => ({ class: cls, effects, reason })
const local = (sub: string, args: string[], reason: string, effects: OperationEffect[] = []): Classification => ({ class: 'G1', effects, reason, git: { sub, args } })

type PathCheck = { ok: true; abs: string; root: string; stats?: Stats } | { ok: false; verdict: Classification }
const bad = (cls: OperationClass, reason: string): PathCheck => ({ ok: false, verdict: verdict(cls, reason) })

/** A literal path proven to be a plain disk path inside the environment, outside every reserved path, reached without links or aliases. */
function checkPath(value: string, scope: OperationScope): PathCheck {
  if (!value || value.length > 1000 || /[\u0000-\u001f]/.test(value)) return bad('U', 'Ruta vacía, demasiado larga o con caracteres de control.')
  if (/^[\\/]{2}/.test(value)) return bad('O', 'Ruta de red o de dispositivo.')
  if (/[*?[\]]/.test(value)) return bad('U', 'Los comodines no se pueden verificar.')
  if (/[$`%{}()<>|;&]/.test(value)) return bad('U', 'La ruta contiene caracteres que PowerShell podría interpretar.')
  if (/^~/.test(value)) return bad('O', 'Directorio personal.')
  const drive = /^[A-Za-z]:(?=[\\/]|$)/.exec(value)
  // Providers (Env:, HKCU:, Function:, Variable:…), drive-relative paths and alternate data streams are not plain disk paths.
  if (!drive && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return bad('O', 'Proveedor de PowerShell (registro, entorno, funciones…).')
  if (/^[A-Za-z]:/.test(value) && !drive) return bad('U', 'Ruta relativa a una unidad.')
  if ((drive ? value.slice(2) : value).includes(':')) return bad('O', 'Flujo de datos alternativo.')
  const abs = path.resolve(scope.cwd, value)
  const root = scope.roots.find(candidate => inside(abs, candidate))
  if (!root) return bad('O', 'Fuera del entorno efectivo.')
  const parts = path.relative(root, abs).split(/[\\/]+/).filter(Boolean)
  for (const part of parts) {
    if (/[. ]$/.test(part)) return bad('U', 'Componente con punto o espacio final: Windows lo descarta.')
    if (/~\d/.test(part)) return bad('U', 'Posible nombre corto 8.3.')
    if (DEVICE.test(part)) return bad('O', 'Nombre de dispositivo.')
  }
  if (scope.reserved(abs)) return bad('P', 'Ruta reservada: metadatos de Git, worktrees de CAS o datos internos.')
  // Same walk as the file tools: no link, junction or alias on the way, and every existing step is its own canonical path.
  try {
    const rootStats = lstatSync(root)
    if (!rootStats.isDirectory() || rootStats.isSymbolicLink() || realpathSync(root) !== root) return bad('U', 'La raíz del entorno no es canónica.')
  } catch { return bad('U', 'No se pudo verificar la raíz del entorno.') }
  let current = root
  let stats: Stats | undefined
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]!)
    try { stats = lstatSync(current) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        // Only the last component may be missing, and its parent exists (it was just walked).
        if (i === parts.length - 1) return { ok: true, abs, root }
        return bad('U', 'Falta un directorio intermedio.')
      }
      return bad('U', 'No se pudo verificar la ruta.')
    }
    if (stats.isSymbolicLink()) return bad('O', 'Enlace simbólico o junction.')
    if (i < parts.length - 1 && !stats.isDirectory()) return bad('U', 'Un componente intermedio no es un directorio.')
    try { if (realpathSync(current) !== current) return bad('U', 'La ruta no es canónica (alias, enlace o nombre corto).') } catch { return bad('U', 'No se pudo canonicalizar la ruta.') }
  }
  return { ok: true, abs, root, ...(stats ? { stats } : {}) }
}

interface FileSpec { params: Readonly<Record<string, 'value' | 'switch'>>; positional: readonly string[] }
const COMMON: Record<string, 'value'> = { erroraction: 'value' }
const FILE_SPECS: Readonly<Record<string, FileSpec>> = {
  'set-content': { params: { path: 'value', literalpath: 'value', value: 'value', encoding: 'value', nonewline: 'switch', ...COMMON }, positional: ['path', 'value'] },
  'add-content': { params: { path: 'value', literalpath: 'value', value: 'value', encoding: 'value', nonewline: 'switch', ...COMMON }, positional: ['path', 'value'] },
  'out-file': { params: { filepath: 'value', literalpath: 'value', encoding: 'value', append: 'switch', noclobber: 'switch', width: 'value', ...COMMON }, positional: ['filepath'] },
  'new-item': { params: { path: 'value', name: 'value', itemtype: 'value', value: 'value', ...COMMON }, positional: ['path'] },
  'copy-item': { params: { path: 'value', literalpath: 'value', destination: 'value', ...COMMON }, positional: ['path', 'destination'] },
  'move-item': { params: { path: 'value', literalpath: 'value', destination: 'value', ...COMMON }, positional: ['path', 'destination'] },
  'rename-item': { params: { path: 'value', literalpath: 'value', newname: 'value', ...COMMON }, positional: ['path', 'newname'] },
  'remove-item': { params: { path: 'value', literalpath: 'value', recurse: 'switch', ...COMMON }, positional: ['path'] },
}
const ENCODINGS = /^(?:utf8|utf8nobom|utf8bom|ascii|unicode|utf32|oem|default)$/i

/** Binds literal arguments to parameter names. Anything else (variables, expressions, unknown or abbreviated parameters) is not provable. */
function bind(command: ParsedCommand, spec: FileSpec): Map<string, string> | undefined {
  const values = new Map<string, string>()
  let next = 0
  const elements = command.elements
  for (let i = 0; i < elements.length; i++) {
    const element = elements[i]!
    if (element.k === 'p') {
      const name = (element.n ?? '').toLowerCase()
      const kind = spec.params[name]
      // The text must be exactly `-Name` or `-Name:value`: an abbreviation (`-Rec`) never matches a full name, so it is not provable.
      if (!kind || values.has(name) || (element.x !== '-' + element.n && !(element.hasArg && element.x?.startsWith('-' + element.n + ':')))) return undefined
      if (kind === 'switch') { if (element.hasArg || element.av != null) return undefined; values.set(name, 'true'); continue }
      if (element.hasArg) { if (element.av == null) return undefined; values.set(name, element.av); continue }
      const following = elements[++i]
      if (!following || (following.k !== 's' && following.k !== 'c')) return undefined
      values.set(name, following.k === 's' ? following.v ?? '' : following.x ?? '')
    } else if (element.k === 's' || element.k === 'c') {
      const name = spec.positional[next++]
      if (!name || values.has(name)) return undefined
      values.set(name, element.k === 's' ? element.v ?? '' : element.x ?? '')
    } else return undefined
  }
  return values
}

const pick = (values: Map<string, string>, ...names: string[]) => names.map(name => values.get(name)).find(value => value !== undefined)
const merge = (items: Classification[]): Classification => items.reduce((worst, item) => RANK.indexOf(item.class) > RANK.indexOf(worst.class) ? item : worst, items[0]!)

function fileCommand(canonical: string, command: ParsedCommand, scope: OperationScope): Classification {
  const spec = FILE_SPECS[canonical]
  const values = spec && bind(command, spec)
  if (!spec || !values) return verdict('U', `${canonical}: argumentos que no se pueden verificar (variables, expresiones, parámetros no admitidos o abreviados).`)
  const encoding = values.get('encoding')
  if (encoding !== undefined && !ENCODINGS.test(encoding)) return verdict('U', 'Codificación no reconocida.')
  const width = values.get('width')
  if (width !== undefined && !/^\d{1,4}$/.test(width)) return verdict('U', 'Ancho no válido.')
  const one = (names: string[], must: 'file' | 'new' | 'any' = 'any'): PathCheck => {
    const value = pick(values, ...names)
    if (value === undefined) return bad('U', 'Falta la ruta.')
    const checked = checkPath(value, scope)
    if (!checked.ok) return checked
    if (key(checked.abs) === key(checked.root)) return bad('U', 'Es la raíz del entorno.')
    if (must === 'file' && !(checked.stats?.isFile() && checked.stats.nlink === 1)) return bad('U', 'No es un archivo existente con un único enlace.')
    if (must === 'new' && checked.stats) return bad('U', 'El destino ya existe: no se sobrescribe.')
    return checked
  }
  switch (canonical) {
    case 'set-content': case 'add-content': case 'out-file': {
      const checked = one(canonical === 'out-file' ? ['filepath', 'literalpath'] : ['path', 'literalpath'])
      if (!checked.ok) return checked.verdict
      if (checked.stats && !(checked.stats.isFile() && checked.stats.nlink === 1)) return verdict('U', 'El destino no es un archivo regular con un único enlace.')
      return verdict('E', 'Escritura de un archivo del entorno.', [{ kind: checked.stats ? 'write' : 'create', path: checked.abs }])
    }
    case 'new-item': {
      const type = (values.get('itemtype') ?? 'file').toLowerCase()
      if (type !== 'file' && type !== 'directory') return verdict('U', 'Solo se verifican archivos y directorios (no enlaces ni junctions).')
      const name = values.get('name')
      let value = values.get('path')
      if (name !== undefined) {
        if (/[\\/:]/.test(name) || !name || name === '.' || name === '..') return verdict('U', 'El nombre no es un nombre simple.')
        value = path.join(value ?? '.', name)
      }
      if (value === undefined) return verdict('U', 'Falta la ruta.')
      const checked = checkPath(value, scope)
      if (!checked.ok) return checked.verdict
      if (checked.stats) return verdict('U', 'El destino ya existe: no se sobrescribe.')
      return verdict('E', type === 'file' ? 'Creación de un archivo.' : 'Creación de un directorio.', [{ kind: 'create', path: checked.abs }])
    }
    case 'copy-item': {
      const source = one(['path', 'literalpath'], 'file'); if (!source.ok) return source.verdict
      const destination = one(['destination'], 'new'); if (!destination.ok) return destination.verdict
      return verdict('E', 'Copia de un archivo a un destino nuevo.', [{ kind: 'create', path: destination.abs }])
    }
    case 'move-item': {
      const source = one(['path', 'literalpath'], 'file'); if (!source.ok) return source.verdict
      const destination = one(['destination'], 'new'); if (!destination.ok) return destination.verdict
      return verdict('E', 'Movimiento de un archivo a un destino nuevo.', [{ kind: 'move', path: source.abs }, { kind: 'create', path: destination.abs }])
    }
    case 'rename-item': {
      const source = one(['path', 'literalpath'], 'file'); if (!source.ok) return source.verdict
      const name = values.get('newname')
      if (!name || /[\\/:]/.test(name) || name === '.' || name === '..') return verdict('U', 'El nombre nuevo no es un nombre simple.')
      const destination = checkPath(path.join(path.dirname(source.abs), name), scope)
      if (!destination.ok) return destination.verdict
      if (destination.stats) return verdict('U', 'El destino ya existe: no se sobrescribe.')
      return verdict('E', 'Renombrado de un archivo a un nombre nuevo.', [{ kind: 'move', path: source.abs }, { kind: 'create', path: destination.abs }])
    }
    case 'remove-item': {
      const checked = one(['path', 'literalpath'])
      if (!checked.ok) return checked.verdict
      if (values.has('recurse')) return verdict('X', 'Borrado recursivo.')
      if (!checked.stats) return verdict('U', 'El destino no existe.')
      if (checked.stats.isFile() && checked.stats.nlink === 1) return verdict('B', 'Borrado de un archivo.', [{ kind: 'delete', path: checked.abs }])
      if (checked.stats.isDirectory()) {
        try { if (!readdirSync(checked.abs).length) return verdict('B', 'Borrado de un directorio vacío.', [{ kind: 'delete', path: checked.abs }]) } catch { return verdict('U', 'No se pudo comprobar que el directorio esté vacío.') }
        return verdict('X', 'Borrado de un directorio con contenido.')
      }
      return verdict('U', 'Tipo de archivo no verificable.')
    }
    default: return verdict('U', 'Comando de archivos no reconocido.')
  }
}

const BRANCH_NAME = /^[A-Za-z0-9._/-]{1,200}$/
const SAFE_REVISION = /^[A-Za-z0-9._/~^@-]{1,200}$/
const X_GIT = new Set(['reset', 'clean', 'restore', 'rebase', 'merge', 'cherry-pick', 'revert', 'update-ref', 'gc', 'prune', 'filter-branch', 'rm', 'mv', 'apply', 'am', 'bisect', 'submodule', 'sparse-checkout', 'reflog', 'stash', 'config'])
const G2_GIT = new Set(['push', 'pull', 'fetch', 'clone', 'ls-remote'])

/** Git beyond the verified queries. Only the forms that merely record work are `G1`; everything else asks. */
function gitCommand(rawArgs: string[], scope: OperationScope): Classification {
  let args = rawArgs
  while (args[0] === '-C') {
    if (!scope.readOnly?.sameDirectory?.(args[1] ?? '')) return verdict('O', 'git -C hacia otro directorio.')
    args = args.slice(2)
  }
  if (!args.length) return verdict('U', 'Git sin subcomando.')
  if (classifyGitArguments(args, scope.readOnly?.isProtected)) return verdict('R', 'Consulta de Git verificada.')
  const [sub, ...rest] = args
  if (sub!.startsWith('-')) return verdict('U', 'Opciones globales de Git.')
  switch (sub) {
    case 'add': {
      // Only explicit literal paths inside the environment: `.`, `-A` and pathspecs need a scope check that does not exist yet.
      if (!rest.length || rest.length > 50) return verdict('U', 'git add sin rutas explícitas.')
      const effects: OperationEffect[] = []
      for (const item of rest) {
        if (item === '--') continue
        if (item.startsWith('-') || item === '.' || item === '..' || item.startsWith(':')) return verdict('U', 'git add con opciones, ".", o pathspec: requiere comprobar su alcance.')
        const checked = checkPath(item, scope)
        if (!checked.ok) return checked.verdict
        if (key(checked.abs) === key(checked.root)) return verdict('U', 'git add de la raíz completa.')
        effects.push({ kind: 'write', path: checked.abs })
      }
      return local('add', rest.filter(item => item !== '--'), 'Preparación de rutas explícitas.', effects)
    }
    case 'commit': return commitArgumentsProblem(args) ? verdict('U', 'Commit fuera de la forma aceptada.') : local('commit', rest, 'Commit con la forma aceptada.')
    case 'switch': {
      const create = rest[0] === '-c'
      const names = create ? rest.slice(1) : rest
      const valid = create ? names.length >= 1 && names.length <= 2 && names.every(item => SAFE_REVISION.test(item) && !item.startsWith('-')) : names.length === 1 && BRANCH_NAME.test(names[0]!) && !names[0]!.startsWith('-')
      return valid ? local('switch', rest, create ? 'Creación de una rama.' : 'Cambio a una rama.') : verdict('U', 'git switch con opciones o argumentos no verificables.')
    }
    case 'checkout': {
      if (rest[0] === '-b' && (rest.length === 2 || rest.length === 3) && rest.slice(1).every(item => SAFE_REVISION.test(item) && !item.startsWith('-'))) return local('checkout', rest, 'Creación de una rama.')
      return verdict('X', 'git checkout puede descartar cambios de archivos.')
    }
    case 'branch': {
      if (rest.length >= 1 && rest.length <= 2 && rest.every(item => BRANCH_NAME.test(item) && !item.startsWith('-'))) return local('branch', rest, 'Creación de una rama.')
      return verdict('X', 'git branch con opciones que borran, mueven o reescriben ramas.')
    }
    default:
      if (sub === 'remote') return verdict('G2', 'git remote fuera de las consultas verificadas.')
      if (sub === 'tag' || sub === 'worktree') return verdict('X', `git ${sub} fuera de las consultas verificadas.`)
      if (G2_GIT.has(sub!)) return verdict(rest.some(item => /^(?:-f|--force(?:-with-lease)?(?:=.*)?)$/.test(item)) ? 'X' : 'G2', 'Git remoto.')
      if (X_GIT.has(sub!)) return verdict('X', `git ${sub}: puede descartar o reescribir trabajo o configuración.`)
      return verdict('U', `git ${sub} no está clasificado.`)
  }
}

const RUNNER = /^(npm|npx|pnpm|yarn|tsc|dotnet|pytest|cargo|go|pip)(?:\.(?:cmd|exe|bat|ps1))?$/i
/** Known runners, for labelling only. A recognized runner executes project code, which nothing here can vouch for. */
function runnerCommand(name: string, args: string[]): Classification {
  const sub = (args.find(item => !item.startsWith('-')) ?? '').toLowerCase()
  switch (name) {
    case 'npx': return verdict('I', 'npx descarga y ejecuta paquetes.')
    case 'tsc': return verdict('T', 'Compilación con tsc (ejecuta la configuración del proyecto).')
    case 'pytest': return verdict('T', 'pytest ejecuta código del proyecto.')
    case 'npm': case 'pnpm': case 'yarn': {
      if (['install', 'i', 'ci', 'add', 'update', 'up', 'upgrade', 'uninstall', 'remove', 'rm', 'un', 'dedupe', 'link'].includes(sub) || (name === 'yarn' && !sub)) return verdict('I', 'Instalación o cambio de dependencias.')
      if (['publish', 'login', 'adduser', 'logout', 'token', 'whoami', 'deprecate', 'unpublish'].includes(sub)) return verdict('G2', 'Operación contra el registro.')
      if (['test', 't', 'run', 'run-script', 'build', 'lint', 'start'].includes(sub)) return verdict('T', 'Ejecuta un script del proyecto: puede ser código arbitrario.')
      return verdict('U', `${name} ${sub}: subcomando no clasificado.`)
    }
    case 'dotnet':
      if (['restore', 'add', 'tool', 'workload', 'new'].includes(sub)) return verdict('I', 'Instalación o generación de proyectos.')
      if (['build', 'test', 'run', 'format', 'clean'].includes(sub)) return verdict('T', 'Ejecuta código del proyecto.')
      return verdict('U', `dotnet ${sub}: subcomando no clasificado.`)
    case 'cargo':
      if (['add', 'install', 'fetch', 'update'].includes(sub)) return verdict('I', 'Instalación o cambio de dependencias.')
      if (['publish', 'login', 'owner', 'yank'].includes(sub)) return verdict('G2', 'Operación contra el registro.')
      if (['build', 'test', 'check', 'clippy', 'fmt', 'run', 'bench', 'doc'].includes(sub)) return verdict('T', 'Ejecuta código del proyecto.')
      return verdict('U', `cargo ${sub}: subcomando no clasificado.`)
    case 'go':
      if (['get', 'install', 'mod', 'work'].includes(sub)) return verdict('I', 'Instalación o cambio de dependencias.')
      if (['build', 'test', 'vet', 'run', 'fmt'].includes(sub)) return verdict('T', 'Ejecuta código del proyecto.')
      return verdict('U', `go ${sub}: subcomando no clasificado.`)
    case 'pip': return ['install', 'uninstall', 'download'].includes(sub) ? verdict('I', 'Instalación de paquetes.') : verdict('U', `pip ${sub}: subcomando no clasificado.`)
    default: return verdict('U', 'Programa no clasificado.')
  }
}

function classifyOne(command: ParsedCommand, parsed: ParsedPowerShell, scope: OperationScope): Classification {
  if (command.name === null || command.op !== 'Unknown') return verdict('U', 'Comando no literal (operador de llamada, expresión o variable).')
  const resolved = command.resolved
  if (command.name.toLowerCase() === 'git') {
    if (!resolved || resolved.type !== 'Application' || !/^git(?:\.exe)?$/i.test(resolved.name) || !resolved.source || !/[\\/]git\.exe$/i.test(resolved.source) || inside(resolved.source, scope.cwd)) return verdict('U', 'No se pudo verificar el ejecutable de Git.')
    if (/--%/.test(parsed.text ?? '--%')) return verdict('U', 'Operador --% .')
    const args = gitArguments(command)
    return args ? gitCommand(args, scope) : verdict('U', 'Argumentos de Git no literales.')
  }
  if (EXTERNAL_PATTERN.test(command.name) || (resolved && EXTERNAL_PATTERN.test(resolved.name))) return verdict('O', 'Red, otros programas o evaluación dinámica.')
  if (resolved?.type === 'Cmdlet' && /^Microsoft\.PowerShell\.(Management|Utility)$/.test(resolved.module)) {
    const canonical = resolved.name.toLowerCase()
    if (canonical in FILE_SPECS) return fileCommand(canonical, command, scope)
  }
  const runner = RUNNER.exec(command.name)
  if (runner && resolved?.type === 'Application' && resolved.source && !scope.roots.some(root => inside(resolved.source!, root)) && !inside(resolved.source, scope.cwd)) {
    const args = gitArguments(command)
    if (!args) return verdict('U', 'Argumentos no literales.')
    const found = runnerCommand(runner[1]!.toLowerCase(), args)
    return found.class === 'T' ? { ...found, runner: { name: runner[1]!.toLowerCase(), args, executable: resolved.source } } : found
  }
  return verdict('U', 'Comando no clasificado.')
}

/** Node types a command may contain to be classified beyond `U`: no scripts, blocks, subexpressions, loops, assignments or method calls. */
const ALLOWED_TYPES = new Set(['ScriptBlockAst', 'NamedBlockAst', 'PipelineAst', 'PipelineChainAst', 'CommandAst', 'CommandExpressionAst', 'CommandParameterAst', 'StringConstantExpressionAst',
  'ConstantExpressionAst', 'ExpandableStringExpressionAst', 'VariableExpressionAst', 'ParenExpressionAst', 'ArrayLiteralAst', 'MemberExpressionAst', 'MergingRedirectionAst', 'FileRedirectionAst'])

/**
 * The most restrictive class among the parts of a command, with the file effects it was proven to have.
 * `parsed` is PowerShell's tree for the command text; undefined (parser unavailable) is `U`.
 */
export function classifyOperation(parsed: ParsedPowerShell | undefined, scope: OperationScope): Classification {
  if (!parsed || parsed.errors !== 0 || !Array.isArray(parsed.types) || !Array.isArray(parsed.commands) || !parsed.commands.length) return verdict('U', 'No se pudo analizar el comando.')
  if (!parsed.types.every(type => ALLOWED_TYPES.has(type))) return verdict('U', 'La sintaxis incluye construcciones no verificables (bloques, asignaciones, métodos, bucles).')
  const nullRedirects = (parsed.redirects ?? []).filter(item => !item.file || item.target?.toLowerCase() === '$null')
  const fileRedirects = (parsed.redirects ?? []).filter(item => item.file && item.target?.toLowerCase() !== '$null')
  const parts: Classification[] = []
  for (const command of parsed.commands) {
    const types = parsed.types.filter(type => type !== 'FileRedirectionAst' || nullRedirects.some(item => item.file))
    const single: ParsedPowerShell = { ...parsed, commands: [command], types, redirects: nullRedirects }
    parts.push(isReadOnlyCommand(single, scope.readOnly?.isProtected ?? (() => false), scope.readOnly ?? {}) ? verdict('R', 'Lectura verificada.') : classifyOne(command, parsed, scope))
  }
  for (const redirect of fileRedirects) {
    if (typeof redirect.value !== 'string' || redirect.stream === undefined) { parts.push(verdict('U', 'Redirección a una ruta no literal.')); continue }
    const checked = checkPath(redirect.value, scope)
    if (!checked.ok) { parts.push(checked.verdict); continue }
    if (checked.stats && !(checked.stats.isFile() && checked.stats.nlink === 1)) { parts.push(verdict('U', 'La redirección apunta a algo que no es un archivo regular.')); continue }
    parts.push(verdict('E', 'Redirección a un archivo del entorno.', [{ kind: checked.stats ? 'write' : 'create', path: checked.abs }]))
  }
  const worst = merge(parts)
  // Property reads are only proven inside the read-only checks; combined with anything else they are not provable.
  const result = parsed.types.includes('MemberExpressionAst') && worst.class !== 'R' ? verdict('U', 'Lectura de propiedades combinada con operaciones que no son de lectura.') : worst
  // The repository-side checks need to know exactly which Git command it is: only when it is the one and only command of the line.
  const single = parts.length === 1 && !fileRedirects.length ? parts[0]! : undefined
  const { git: _git, runner: _runner, ...plain } = result
  return { ...plain, effects: parts.flatMap(part => part.effects), ...(single?.git ? { git: single.git } : {}), ...(single?.runner ? { runner: single.runner } : {}) }
}
