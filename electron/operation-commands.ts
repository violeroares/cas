/**
 * Permisos 2.1: names the PowerShell parser must resolve for the operation classifier, beyond the read-only set of `powershell-policy`.
 * The parser only resolves the names it is told about (resolving anything else could auto-load modules), and resolves an alias through its target.
 * Aliases are listed with their cmdlet so the classifier works on the real command (`resolved.name`) and never on what the model typed.
 */
export const FILE_CMDLETS = ['Set-Content', 'Add-Content', 'Out-File', 'New-Item', 'Copy-Item', 'Move-Item', 'Rename-Item', 'Remove-Item'] as const
const FILE_ALIASES = ['sc', 'ac', 'ni', 'cpi', 'cp', 'copy', 'mi', 'mv', 'move', 'rni', 'ren', 'ri', 'rm', 'del', 'erase', 'rd', 'rmdir', 'md', 'mkdir']
/** Programs the classifier recognizes by name; each must still resolve to a real application outside the working folder. */
export const RUNNER_NAMES = ['npm', 'npx', 'pnpm', 'yarn', 'tsc', 'dotnet', 'pytest', 'cargo', 'go', 'pip'] as const
/** Cmdlets and programs that reach the network or start other programs: recognized by name only to label them, never to allow them. */
const EXTERNAL_NAMES = ['Invoke-WebRequest', 'iwr', 'curl', 'wget', 'Invoke-RestMethod', 'irm', 'Start-Process', 'saps', 'start', 'ssh', 'scp', 'Invoke-Command', 'icm', 'Invoke-Expression', 'iex']

export const OPERATION_KNOWN_NAMES: readonly string[] = [...FILE_CMDLETS, ...FILE_ALIASES, ...RUNNER_NAMES, ...EXTERNAL_NAMES].map(name => name.toLowerCase())
export const EXTERNAL_PATTERN = /^(?:invoke-webrequest|iwr|curl|wget|invoke-restmethod|irm|start-process|saps|start|ssh|scp|invoke-command|icm|invoke-expression|iex)(?:\.exe)?$/i
