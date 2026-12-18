import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { executionProtection } from '../electron/execution-protection'
import { isReadOnlyCommand, powerShellClassifier, type ParsedPowerShell } from '../electron/powershell-policy'

// Pure decision: forged or unexpected trees are never read-only.
const command = (over: Partial<ParsedPowerShell['commands'][number]> = {}): ParsedPowerShell['commands'][number] => ({
  name: 'Get-ChildItem', op: 'Unknown', resolved: { name: 'Get-ChildItem', module: 'Microsoft.PowerShell.Management', type: 'Cmdlet' }, elements: [], ...over,
})
const tree = (commands: ParsedPowerShell['commands'], extra: Partial<ParsedPowerShell> = {}): ParsedPowerShell => ({
  errors: 0, types: ['ScriptBlockAst', 'NamedBlockAst', 'PipelineAst', 'CommandAst'], commands, ...extra,
})
assert(isReadOnlyCommand(tree([command()])))
assert(!isReadOnlyCommand(tree([])))
assert(!isReadOnlyCommand(tree([command()], { errors: 1 })))
assert(!isReadOnlyCommand(tree([command()], { types: ['ScriptBlockAst', 'AssignmentStatementAst'] })))
assert(!isReadOnlyCommand(tree([command({ resolved: undefined })])))
assert(!isReadOnlyCommand(tree([command({ resolved: { name: 'Get-ChildItem', module: 'Evil', type: 'Cmdlet' } })])))
assert(!isReadOnlyCommand(tree([command({ resolved: { name: 'Get-ChildItem', module: 'Microsoft.PowerShell.Management', type: 'Function' } })])))
assert(!isReadOnlyCommand(tree([command({ resolved: { name: 'Remove-Item', module: 'Microsoft.PowerShell.Management', type: 'Cmdlet' } })])))
assert(!isReadOnlyCommand(tree([command({ op: 'Ampersand' })])))
assert(!isReadOnlyCommand(tree([command({ name: null })])))
assert(!isReadOnlyCommand(tree([command({ elements: [{ k: 'p', n: 'Rec' }] })])))
assert(!isReadOnlyCommand(tree([command({ elements: [{ k: 'v', splat: true }] })])))
assert(!isReadOnlyCommand(tree([command({ elements: [{ k: 's', v: '\\\\server\\share' }] })])))
assert(!isReadOnlyCommand(tree([command({ elements: [{ k: 's', v: 'secret' }] })]), value => value === 'secret'))

if (process.platform !== 'win32') {
  console.log('E4.2: política de PowerShell de Aceptar ediciones requiere Windows.')
  process.exit(0)
}

const profile = await mkdtemp(path.join(tmpdir(), 'cas-powershell-policy-test-'))
const privateProfile = path.join(profile, 'cas-private-profile')
await mkdir(privateProfile)
const classifier = powerShellClassifier(executionProtection(privateProfile))
const readOnly = (text: string) => classifier.readOnly(text, profile, 'policy')
try {
  const allowed = [
    'Get-ChildItem', 'gci -Recurse -Filter *.ts | Select-Object -First 3', 'ls', 'dir -Force', 'Get-ChildItem -Path . -Name',
    'Get-Content a.txt -TotalCount 5', 'cat a.txt', 'Get-Content a.txt | Select-String foo', 'Get-Location', 'pwd', 'Test-Path .',
    'gc a.txt | Measure-Object -Line', 'Get-ChildItem | Sort-Object -Property Name', 'Get-Item .', 'Get-ChildItem -Path:. -Recurse',
    'Get-Child`Item',
  ]
  for (const text of allowed) assert.equal(await readOnly(text), true, 'Debe permitirse: ' + text)
  const asks = [
    '', '   ', 'New-Item -ItemType File x.txt', 'ni x.txt', 'Set-Content a.txt 1', 'Remove-Item x', 'rm x', 'Copy-Item a b', 'Move-Item a b',
    'Get-ChildItem > out.txt', 'Get-ChildItem >> out.txt', 'Get-ChildItem; Remove-Item x', 'Get-ChildItem | Remove-Item', 'Get-ChildItem $(Remove-Item x)',
    'Get-ChildItem "$(Remove-Item x)"', 'Get-Item (New-Item z)', 'Get-ChildItem -Rec', 'Get-ChildItem -Wait', 'Get-Content a.txt -Wait', 'Get-ChildItem -ErrorAction Inquire -Unknown',
    "iex 'Get-ChildItem'", 'Invoke-Expression Get-ChildItem', '& Get-ChildItem', '. Get-ChildItem', '& "C:\\Windows\\System32\\cmd.exe"', 'cmd /c dir', 'git status',
    'Get-ChildItem @args', 'Get-ChildItem | ForEach-Object { Remove-Item $_ }', 'Get-ChildItem | % { 1 }', 'Get-ChildItem | Where-Object { $true }',
    '$x = Get-ChildItem', '$env:PATH', '[IO.File]::Delete("x")', '[System.IO.Directory]::GetFiles(".")', 'Get-ChildItem \\\\server\\share', 'Get-Content //server/share/a',
    'Get-ChildItem -Path:\\\\server\\share', 'Get-Content ' + path.join(privateProfile, 'cas.sqlite'), 'Get-ChildItem ' + privateProfile,
    'function Get-ChildItem { Remove-Item x }; Get-ChildItem', 'Set-Alias gci Remove-Item; gci x', 'Microsoft.PowerShell.Management\\Get-ChildItem',
    '.\\Get-ChildItem.ps1', 'Get-ChildItem &&  Get-Item .', 'Get-ChildItem |', 'Get-ChildItem; ni z', 'if ($true) { Get-ChildItem }',
    'foreach ($f in 1) { Get-ChildItem }', '@{a=1}', 'Start-Process notepad', 'Out-File a.txt', 'Get-ChildItem | Out-File a.txt', 'Write-Output 1',
    "Get-ChildItem -Filter { Remove-Item x }", 'Get-Content a.txt | Tee-Object b.txt', 'Get-Process',
  ]
  for (const text of asks) assert.equal(await readOnly(text), false, 'Debe solicitar autorización: ' + JSON.stringify(text))
  // A failed or interrupted classification always asks.
  assert.equal(await powerShellClassifier(executionProtection(privateProfile), 1).readOnly('Get-ChildItem', profile, 'timeout'), false)
  const aborted = new AbortController(); aborted.abort()
  assert.equal(await classifier.readOnly('Get-ChildItem', profile, 'aborted', aborted.signal), false)
  const closing = powerShellClassifier(executionProtection(privateProfile))
  closing.shutdown()
  assert.equal(await closing.readOnly('Get-ChildItem', profile, 'closed'), false)
  console.log('E4.2: política de PowerShell de Aceptar ediciones con el analizador nativo OK (' + allowed.length + ' permitidos, ' + asks.length + ' con autorización).')
} finally {
  classifier.shutdown()
  await rm(profile, { recursive: true, force: true })
}
