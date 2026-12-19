import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { getPowerShellConfig } from '@earendil-works/pi-coding-agent'
import { toolEnvironment, type ExecutionProtection } from './execution-protection'
import { classifyGitArguments, mentionsGit, repositoryAllowsAgentRead } from './git-read-policy'
import { OPERATION_KNOWN_NAMES } from './operation-commands'
import { COMMIT_FORM, commitArgumentsProblem, commitHeadSnapshot, commitStateProblem } from './git-commit-policy'

/**
 * Conservative read-only classification of PowerShell commands for "Aceptar ediciones".
 * PowerShell's own parser (System.Management.Automation.Language.Parser) builds the syntax tree without executing anything.
 * Main decides from that tree. Anything that cannot be verified as read-only is reported as not read-only,
 * and the caller then asks the user for authorization.
 */

export interface ParsedElement { k: 'p' | 's' | 'c' | 'v' | 'o'; n?: string; hasArg?: boolean; av?: string | null; v?: string; splat?: boolean; t?: string; x?: string }
export interface ParsedCommand {
  name: string | null
  op: string
  resolved?: { name: string; module: string; type: string; source?: string }
  elements: ParsedElement[]
}
/** Property reads (`(Get-Location).Path`) and redirections found in the tree, reported by the parser process. Absent in trees that have neither. */
export interface ParsedMember { invoke: boolean; static: boolean; name: string | null; target: string }
export interface ParsedRedirect { file: boolean; target: string | null; /** The literal path when the target is a plain string constant. */ value?: string | null; append?: boolean; stream?: string }
export interface ParsedPowerShell { errors: number; types: string[]; commands: ParsedCommand[]; text?: string; members?: ParsedMember[]; redirects?: ParsedRedirect[] }
/** What only the caller knows: whether a path names the folder the command already runs in. */
export interface ReadOnlyContext { sameDirectory?: (value: string) => boolean }

interface CommandPolicy { canonical: string; params: readonly string[]; modules: readonly string[]; /** Every path argument must be the working folder itself, and there must be one (Set-Location). */ onlyWorkingFolder?: boolean }
const management = ['Microsoft.PowerShell.Management'], utility = ['Microsoft.PowerShell.Utility']
const common = ['erroraction']

// Initial reduced list. Parameters are matched by full name only: abbreviations, unknown parameters and every
// parameter that can write, execute or wait are intentionally absent.
const POLICIES: readonly CommandPolicy[] = [
  { canonical: 'Get-ChildItem', modules: management, params: ['path', 'literalpath', 'filter', 'include', 'exclude', 'recurse', 'depth', 'force', 'name', 'file', 'directory', 'hidden', 'readonly', 'system', ...common] },
  { canonical: 'Get-Content', modules: management, params: ['path', 'literalpath', 'totalcount', 'tail', 'raw', 'encoding', ...common] },
  { canonical: 'Get-Item', modules: management, params: ['path', 'literalpath', 'force', ...common] },
  { canonical: 'Get-Location', modules: management, params: [...common] },
  { canonical: 'Test-Path', modules: management, params: ['path', 'literalpath', 'pathtype', ...common] },
  { canonical: 'Select-String', modules: utility, params: ['pattern', 'path', 'literalpath', 'simplematch', 'casesensitive', 'context', 'list', 'quiet', 'notmatch', ...common] },
  { canonical: 'Measure-Object', modules: utility, params: ['property', 'line', 'word', 'character', 'sum', 'average', 'maximum', 'minimum', ...common] },
  { canonical: 'Select-Object', modules: utility, params: ['first', 'last', 'skip', 'property', 'expandproperty', 'unique', ...common] },
  { canonical: 'Sort-Object', modules: utility, params: ['property', 'descending', 'unique', ...common] },
  // Staying in the folder the command already runs in changes nothing, so `cd <that folder>; git status` stays verifiable.
  { canonical: 'Set-Location', modules: management, params: ['path', 'literalpath'], onlyWorkingFolder: true },
]
const ALIASES: Readonly<Record<string, string>> = {
  gci: 'Get-ChildItem', ls: 'Get-ChildItem', dir: 'Get-ChildItem', gc: 'Get-Content', cat: 'Get-Content', type: 'Get-Content',
  gi: 'Get-Item', gl: 'Get-Location', pwd: 'Get-Location', cd: 'Set-Location', sl: 'Set-Location', chdir: 'Set-Location', sls: 'Select-String', measure: 'Measure-Object', select: 'Select-Object', sort: 'Sort-Object',
}
const byName = new Map<string, CommandPolicy>()
for (const policy of POLICIES) byName.set(policy.canonical.toLowerCase(), policy)
const policyFor = (name: string) => byName.get((ALIASES[name.toLowerCase()] ?? name).toLowerCase())
/** Names whose effective resolution the parser process verifies. Nothing else is looked up, so no module is auto-loaded. */
export const knownCommandNames = [...byName.keys(), ...Object.keys(ALIASES), 'git', ...OPERATION_KNOWN_NAMES]

// Only syntax with no side effects and no code blocks: no assignments, redirections, method calls, types,
// script blocks, sub-expressions, functions, hashtables or loops. Nested commands are classified separately.
const ALLOWED_NODE_TYPES = new Set(['ScriptBlockAst', 'NamedBlockAst', 'PipelineAst', 'CommandAst', 'CommandExpressionAst', 'CommandParameterAst',
  'StringConstantExpressionAst', 'ConstantExpressionAst', 'ExpandableStringExpressionAst', 'VariableExpressionAst', 'ParenExpressionAst', 'ArrayLiteralAst',
  // `a && b` (PowerShell 7), property reads and stream redirections: each is checked separately below.
  'PipelineChainAst', 'MemberExpressionAst', 'MergingRedirectionAst', 'FileRedirectionAst'])
/** Properties that only report where something is or what it is called. */
const SAFE_PROPERTIES = new Set(['path', 'name', 'fullname', 'length', 'count', 'basename', 'extension'])

/** Arguments exactly as git receives them, or null when any element could be expanded, evaluated or reinterpreted by PowerShell. */
export function gitArguments(command: ParsedCommand): string[] | null {
  const args: string[] = []
  for (const element of command.elements) {
    if (element.k === 'p') {
      if (!element.n || element.hasArg || element.av != null || element.x !== '-' + element.n) return null
      args.push(element.x)
    } else if (element.k === 's') {
      const { v, x } = element
      if (v === undefined || x === undefined) return null
      const quoted = x.length === v.length + 2 && (x[0] === '"' || x[0] === "'") && x.at(-1) === x[0] && x.slice(1, -1) === v
      if (x !== v && !quoted) return null
      args.push(v)
    } else if (element.k === 'c') {
      if (!element.x || !/^\d{1,6}$/.test(element.x)) return null
      args.push(element.x)
    } else return null
  }
  return args
}

/** Pure decision over the parsed tree. `isProtected` reports paths that must never be read automatically. */
export function isReadOnlyCommand(parsed: ParsedPowerShell, isProtected: (value: string) => boolean = () => false, context: ReadOnlyContext = {}): boolean {
  if (!parsed || parsed.errors !== 0 || !Array.isArray(parsed.types) || !Array.isArray(parsed.commands) || !parsed.commands.length) return false
  if (!parsed.types.every(type => ALLOWED_NODE_TYPES.has(type))) return false
  // Property reads: only plain (non-static, non-invoked) reads of a safe property on a parenthesised command. Redirections: stream merges and `$null` only, never a file.
  if (parsed.types.includes('MemberExpressionAst') && (!Array.isArray(parsed.members) || !parsed.members.length ||
    !parsed.members.every(item => item && !item.invoke && !item.static && item.target === 'ParenExpressionAst' && typeof item.name === 'string' && SAFE_PROPERTIES.has(item.name.toLowerCase())))) return false
  if (parsed.types.includes('FileRedirectionAst') && (!Array.isArray(parsed.redirects) || !parsed.redirects.every(item => item && (!item.file || item.target?.toLowerCase() === '$null')))) return false
  const unsafeValue = (value: string | null | undefined) => value != null && (/^[\\/]{2}/.test(value) || /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || isProtected(value))
  for (const command of parsed.commands) {
    if (command.name === null || command.op !== 'Unknown') return false
    if (command.name.toLowerCase() === 'git') {
      // E4.3.3: only `git` resolved to the real application, with verified read-only arguments (the repository itself is checked by the caller).
      const app = command.resolved
      if (!app || app.type !== 'Application' || !/^git(?:\.exe)?$/i.test(app.name) || !app.source || !/[\\/]git\.exe$/i.test(app.source) || /--%/.test(parsed.text ?? '--%')) return false
      let args = gitArguments(command)
      // `git -C <this folder> …` is the same as running in it; any other directory could be a nested repository with its own configuration.
      while (args && args[0] === '-C') {
        if (!context.sameDirectory?.(args[1] ?? '')) return false
        args = args.slice(2)
      }
      if (!args || !classifyGitArguments(args, isProtected)) return false
      continue
    }
    const policy = policyFor(command.name)
    const resolved = command.resolved
    if (!policy || !resolved || resolved.type !== 'Cmdlet' || resolved.name.toLowerCase() !== policy.canonical.toLowerCase() || !policy.modules.includes(resolved.module)) return false
    if (policy.onlyWorkingFolder && !command.elements.some(element => element.k === 's' || (element.k === 'p' && element.av != null))) return false
    for (const element of command.elements) {
      if (element.k === 'p') {
        if (!element.n || !policy.params.includes(element.n.toLowerCase()) || unsafeValue(element.av) || (policy.onlyWorkingFolder && element.av != null && !context.sameDirectory?.(element.av))) return false
      } else if (element.k === 's') {
        if (unsafeValue(element.v) || (policy.onlyWorkingFolder && !context.sameDirectory?.(element.v ?? ''))) return false
      } else if (element.k === 'v') {
        if (element.splat) return false
      } else if (element.k === 'o') {
        if (!['ParenExpressionAst', 'ExpandableStringExpressionAst', 'ArrayLiteralAst'].includes(element.t ?? '')) return false
      } else if (element.k !== 'c') return false
    }
  }
  return true
}

// A commit is a single `git commit` with plain literal arguments: no pipelines, chains, expansions, redirections or sub-expressions.
const COMMIT_NODE_TYPES = new Set(['ScriptBlockAst', 'NamedBlockAst', 'PipelineAst', 'CommandAst', 'CommandParameterAst', 'StringConstantExpressionAst', 'ConstantExpressionAst'])
// Commands that can run git without it being a plain `git` command: the call operator and other programs or shells.
const INDIRECT_RUNNERS = /^(?:cmd|cmd\.exe|powershell|powershell\.exe|pwsh|pwsh\.exe|bash|sh|wsl|start|start-process|invoke-expression|iex|invoke-command|icm|invoke-item|ii|start-job)$/i

/** Pure decision over the parsed tree: the reason a command involving `git commit` is not accepted, or undefined when it is accepted or is not a commit. */
export function commitProblem(parsed: ParsedPowerShell | undefined, text: string): string | undefined {
  if (!mentionsGit(text) || !/commit/i.test(text)) return undefined
  if (!parsed || parsed.errors !== 0 || !Array.isArray(parsed.commands) || !parsed.commands.length) return 'No se pudo verificar el comando del commit. ' + COMMIT_FORM
  // Any spelling of the git executable counts (`git`, `git.exe`, a full path); only plain `git` can be verified, so the others are rejected below.
  const plain = parsed.commands.filter(item => item.name != null && /(?:^|[\\/])git(?:\.exe)?$/i.test(item.name))
  const related = plain.some(item => { const args = gitArguments(item); return !args || args[0] === 'commit' || (args[0]!.startsWith('-') && args.includes('commit')) })
  // Plain git commands that are not a commit (`git log --grep commit`) are not this rule's business; text that only mentions it is too.
  const indirect = parsed.commands.some(item => item.name === null || INDIRECT_RUNNERS.test(item.name))
  if (!related && !indirect) return undefined
  if (parsed.commands.length !== 1 || plain.length !== 1 || plain[0]!.op !== 'Unknown' || plain[0]!.name?.toLowerCase() !== 'git' || !parsed.types?.every(type => COMMIT_NODE_TYPES.has(type)) || /--%/.test(parsed.text ?? '--%')) return 'El commit debe ser un único comando git sin tuberías, encadenados ni expresiones. ' + COMMIT_FORM
  const app = plain[0]!.resolved
  if (!app || app.type !== 'Application' || !/^git(?:\.exe)?$/i.test(app.name) || !app.source || !/[\\/]git\.exe$/i.test(app.source)) return 'No se pudo verificar el ejecutable de Git. ' + COMMIT_FORM
  const args = gitArguments(plain[0]!)
  if (!args) return 'Los argumentos del commit deben ser texto literal. ' + COMMIT_FORM
  return commitArgumentsProblem(args)
}

const PARSER_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
try {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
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
  @{ errors = @($errors).Count; types = $types; commands = $commands; text = $text; members = $members; redirects = $redirects } | ConvertTo-Json -Compress -Depth 8
} catch { @{ error = [string]$_ } | ConvertTo-Json -Compress }
`

/** Main-only classifier. Spawns the same PowerShell executable Pi uses, directly, only to parse. */
export function powerShellClassifier(protection: ExecutionProtection, timeoutMs = 8000) {
  const children = new Map<ChildProcess, string>()
  let closed = false
  const encoded = Buffer.from(PARSER_SCRIPT, 'utf16le').toString('base64')

  function parse(command: string, sessionId: string, signal?: AbortSignal): Promise<ParsedPowerShell | undefined> {
    if (process.platform !== 'win32' || closed || signal?.aborted) return Promise.resolve(undefined)
    return new Promise(resolve => {
      let child: ChildProcess
      try {
        const { shell } = getPowerShellConfig()
        child = spawn(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
          windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: toolEnvironment(process.env, protection),
        })
      } catch { resolve(undefined); return }
      children.set(child, sessionId)
      let output = ''
      let settled = false
      const finish = (value: ParsedPowerShell | undefined) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        children.delete(child)
        if (child.exitCode === null) child.kill()
        resolve(value)
      }
      const abort = () => finish(undefined)
      const timer = setTimeout(abort, timeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      child.stdout!.setEncoding('utf8')
      child.stdout!.on('data', chunk => { output += chunk; if (output.length > 4_000_000) abort() })
      child.once('error', abort)
      child.once('close', () => {
        try {
          const value = JSON.parse(output.trim().split(/\r?\n/).at(-1) ?? '')
          finish(value && typeof value === 'object' && !('error' in value) ? value as ParsedPowerShell : undefined)
        } catch { finish(undefined) }
      })
      child.stdin!.on('error', abort)
      child.stdin!.end(JSON.stringify({ command: Buffer.from(command, 'utf8').toString('base64'), known: knownCommandNames }))
    })
  }

  return {
    /** True only when the command is verifiably read-only. Any failure, timeout or doubt returns false. */
    async readOnly(command: string, cwd: string, sessionId: string, signal?: AbortSignal): Promise<boolean> {
      try {
        const parsed = await parse(command, sessionId, signal)
        if (!parsed) return false
        const here = path.resolve(cwd)
        const normalize = (value: string) => { const resolved = path.resolve(here, value); return process.platform === 'win32' ? resolved.toLowerCase() : resolved }
        if (!isReadOnlyCommand(parsed, value => {
          try { return protection.protectedPath(path.resolve(cwd, value)) } catch { return true }
        }, { sameDirectory: value => !!value && !/[*?[\]]/.test(value) && normalize(value) === normalize(here) })) return false
        const git = parsed.commands.filter(item => item.name?.toLowerCase() === 'git')
        if (!git.length) return true
        // The executable must live outside the working folder, and the repository must not carry configuration that makes git run programs.
        const inside = (file: string) => { const relative = path.relative(path.resolve(cwd), path.resolve(file)); return !relative.startsWith('..') && !path.isAbsolute(relative) }
        if (git.some(item => !item.resolved?.source || inside(item.resolved.source))) return false
        return await repositoryAllowsAgentRead(protection, cwd, signal, git[0]!.resolved!.source)
      } catch { return false }
    },
    /**
     * E4.3.5: reason a `git commit` is not accepted (form or repository state), or undefined when it is accepted or the command is not a commit.
     * It never replaces the user's authorization and never runs repository code.
     */
    async commit(command: string, cwd: string, sessionId: string, signal?: AbortSignal): Promise<string | undefined> {
      try {
        if (!mentionsGit(command) || !/commit/i.test(command)) return undefined
        const parsed = await parse(command, sessionId, signal)
        const problem = commitProblem(parsed, command)
        if (problem || !parsed) return problem
        const git = parsed.commands.find(item => item.name?.toLowerCase() === 'git')
        if (!git || !gitArguments(git) || gitArguments(git)![0] !== 'commit') return undefined
        const inside = (file: string) => { const relative = path.relative(path.resolve(cwd), path.resolve(file)); return !relative.startsWith('..') && !path.isAbsolute(relative) }
        if (!git.resolved?.source || inside(git.resolved.source)) return 'El ejecutable de Git no es confiable. ' + COMMIT_FORM
        return await commitStateProblem(protection, cwd, signal, git.resolved.source)
      } catch { return 'No se pudo verificar el comando del commit. ' + COMMIT_FORM }
    },
    /**
     * E4.4.5: for a command that is an accepted `git commit`, the working tree identity, HEAD reference and commit it would act on (`snapshot`, undefined when it
     * cannot be verified). `commit: false` for anything else. Compared before and after the user's authorization.
     */
    async commitHead(command: string, cwd: string, sessionId: string, signal?: AbortSignal): Promise<{ commit: boolean; snapshot?: string }> {
      try {
        if (!mentionsGit(command) || !/commit/i.test(command)) return { commit: false }
        const parsed = await parse(command, sessionId, signal)
        const git = parsed?.commands.find(item => item.name?.toLowerCase() === 'git')
        if (!parsed || !git || commitProblem(parsed, command) || gitArguments(git)?.[0] !== 'commit') return { commit: false }
        if (!git.resolved?.source) return { commit: true }
        const snapshot = await commitHeadSnapshot(protection, cwd, signal, git.resolved.source)
        return snapshot === undefined ? { commit: true } : { commit: true, snapshot }
      } catch { return { commit: true } }
    },
    /** The syntax tree of a command, from PowerShell's own parser (nothing is executed). Undefined when it cannot be verified. */
    parseCommand(command: string, sessionId: string, signal?: AbortSignal) { return parse(command, sessionId, signal) },
    close(sessionId: string) { for (const [child, id] of children) if (id === sessionId) child.kill() },
    shutdown() { closed = true; for (const child of children.keys()) child.kill() },
  }
}
