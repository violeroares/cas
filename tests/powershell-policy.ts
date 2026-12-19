import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { executionProtection } from '../electron/execution-protection'
import { classifyGitArguments, mentionsGit } from '../electron/git-read-policy'
import { commitArgumentsProblem } from '../electron/git-commit-policy'
import { isBranchChangeCommand, isCommitCommand } from '../electron/branch-guard'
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

// E4.3.3: pure classification of git arguments. Only verified status/diff/log/branch queries are read-only.
const gitAllowed = [
  'status', 'status -s -b', 'status -sb', 'status --porcelain=v2 --branch', 'status --short --untracked-files=all', 'status -uno', 'status --ignored', 'status -- src/a.ts',
  'diff', 'diff --stat', 'diff --cached --name-only', 'diff --staged', 'diff HEAD~1 HEAD', 'diff main..feature -- src/a.ts', 'diff -U5 --no-color', 'diff --diff-filter=AM --name-status', 'diff --no-ext-diff --no-textconv',
  'log', 'log --oneline', 'log --oneline -n 5', 'log -5', 'log --max-count=10 --graph --decorate --all', 'log --format=%H', 'log --pretty=oneline --since=2.weeks', 'log --author=chris --grep=fix',
  'log -p -- src/a.ts', 'log --stat main..HEAD', 'log -S foo'.replace(' foo', 'foo'), 'log --follow -- src/a.ts', 'log --date=short --pretty=format:%h-%s',
  'branch', 'branch -a', 'branch -r', 'branch -vv', 'branch --show-current', 'branch --list', 'branch --list feat/*', 'branch -a --list main',
  // Permisos, fase 1: consultas de lectura adicionales.
  'rev-parse HEAD', 'rev-parse --abbrev-ref HEAD', 'rev-parse --short HEAD', 'rev-parse --short=8 HEAD', 'rev-parse --show-toplevel', 'rev-parse --is-inside-work-tree', 'symbolic-ref -q HEAD', 'symbolic-ref --short HEAD',
  'show', 'show HEAD', 'show HEAD --stat', 'show -s --format=%H HEAD', 'show HEAD:README.md', 'remote', 'remote -v', 'remote get-url origin', 'stash list', 'ls-files', 'ls-files -m -o --exclude-standard', 'tag', 'tag -l', 'tag --list v1',
  'worktree list', 'worktree list --porcelain', 'config --get user.name', 'config --local --get user.email', 'describe --tags --always', 'rev-list --count HEAD', 'rev-list --max-count=5 main..HEAD',
].map(text => text.split(' '))
for (const args of gitAllowed) assert(classifyGitArguments(args), 'git debe permitirse: ' + args.join(' '))
const gitAsks = [
  '', 'commit -m x', 'add .', 'checkout main', 'checkout -b x', 'switch x', 'restore a', 'reset --hard', 'clean -fd', 'stash', 'push', 'pull', 'fetch', 'merge x', 'rebase x', 'cherry-pick x', 'revert x', 'tag v1', 'rm a', 'mv a b',
  'config user.name x', 'config --list', 'config --get remote.origin.url', 'config --get-all user.name', 'remote add o u', 'remote show origin', 'remote set-url o u', 'blame a', 'grep x', 'reflog', 'rev-parse --git-path hooks', 'rev-parse -- x', 'symbolic-ref HEAD refs/heads/x', 'symbolic-ref -d HEAD', 'stash drop', 'stash pop', 'tag -d v1', 'ls-files --exclude-from=x', 'describe --broken', 'show --output=x HEAD', 'worktree remove x', 'worktree prune', 'worktree add x', 'submodule update', 'gc', 'init', 'clone u', 'apply p', 'am p', 'bisect start', 'notes add', 'update-ref x y',
  '-C x status', '-c core.pager=evil status', '--git-dir=x status', '--no-pager status', '--exec-path=x status', 'help status', 'Status', 'STATUS',
  'branch new', 'branch new main', 'branch -d x', 'branch -D x', 'branch -m a b', 'branch -M a b', 'branch -c a b', 'branch --delete x', 'branch --move a b', 'branch --copy a b', 'branch --set-upstream-to=x', 'branch -u x', 'branch --unset-upstream',
  'branch -f x main', 'branch --force x', 'branch --edit-description', 'branch -l x', 'branch --track x', 'branch --contains x', 'branch -a x', 'branch -- x', 'branch --list -d x', 'branch --create-reflog x',
  'diff --output=out.txt', 'diff --output out.txt', 'log --output=x', 'diff --no-index a b', 'diff --ext-diff', 'diff --textconv', 'diff --exit-code', 'diff -O x', 'diff --ext-diff main', 'diff --submodule', 'log --show-signature', 'log --exec=x', 'log --textconv', 'log --ext-diff',
  'log --format=%H > x', 'log --pretty=format:%h %s'.replace('%h %s', '%h;%s'), 'log --git-dir=x', 'log --work-tree=x', 'log --upload-pack=x', 'log --format="%(x)"', 'log -n', 'log -n x', 'log -n -5', 'log --max-count=x', 'log -S',
  'status --ignore-submodules', 'status -c x', 'status --porcelain=v3', 'status --column', 'status --find-renames', 'status -u=all', 'status --untracked-files=bad', 'status ../x', 'status -- ..\\x', 'status C:\\x', 'status \\\\server\\share', 'status /abs', 'status ~/x',
  'diff HEAD:secret.txt ..\\..\\x', 'diff -- ../../x', 'log -- /etc/passwd', 'log -- C:\\Windows', 'diff a b c d e f'.replace('c d e f', 'c;d'), 'log a|b', 'log a&b', 'log a`b', 'log $x', 'log {x}', 'log (x)', 'log "x y"', "log 'x y'", 'log a"b', "log a'b",
].map(text => text === '' ? [] : text.split(' '))
for (const args of gitAsks) assert(!classifyGitArguments(args), 'git debe solicitar autorización: ' + args.join(' '))
assert(!classifyGitArguments(['status', 'secret'], value => value === 'secret'))
assert(!classifyGitArguments(Array(41).fill('--oneline')))
assert(!classifyGitArguments(['log', '--oneline', 'x'.repeat(201)]))

// E4.3.3: syntax tree decision for git. Anything that is not the real git application, or has an element PowerShell could reinterpret, asks.
const gitCommand = (elements: ParsedPowerShell['commands'][number]['elements'], over: Partial<ParsedPowerShell['commands'][number]> = {}): ParsedPowerShell['commands'][number] => ({
  name: 'git', op: 'Unknown', resolved: { name: 'git.exe', module: '', type: 'Application', source: 'C:\\Program Files\\Git\\mingw64\\bin\\git.exe' }, elements, ...over,
})
const word = (value: string) => ({ k: 's' as const, v: value, x: value })
const gitTree = (commands: ParsedPowerShell['commands'], text = 'git status') => tree(commands, { text })
assert(isReadOnlyCommand(gitTree([gitCommand([word('status')])])))
assert(isReadOnlyCommand(gitTree([gitCommand([word('log'), word('--oneline'), { k: 'p', n: 'n', hasArg: false, av: null, x: '-n' }, { k: 'c', x: '5' }])])))
assert(isReadOnlyCommand(gitTree([gitCommand([word('log')]), command({ name: 'Select-Object', resolved: { name: 'Select-Object', module: 'Microsoft.PowerShell.Utility', type: 'Cmdlet' }, elements: [{ k: 'p', n: 'First', hasArg: false, av: null }, { k: 'c' }] })])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')], { resolved: undefined })])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')], { resolved: { name: 'git', module: '', type: 'Function' } })])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')], { resolved: { name: 'git', module: '', type: 'Alias' } })])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')], { resolved: { name: 'git.exe', module: '', type: 'Application' } })])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')], { resolved: { name: 'evil.exe', module: '', type: 'Application', source: 'C:\\x\\git.exe' } })])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')], { resolved: { name: 'git.exe', module: '', type: 'Application', source: 'C:\\x\\other.exe' } })])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')], { op: 'Ampersand' })])))
assert(!isReadOnlyCommand(tree([gitCommand([word('status')])], {})))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status')])], 'git status --% --x')))
assert(!isReadOnlyCommand(gitTree([gitCommand([{ k: 's', v: 'status', x: '"status' }])])))
assert(!isReadOnlyCommand(gitTree([gitCommand([{ k: 's', v: 'status', x: 'stat`us' }])])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status'), { k: 'p', n: 'n', hasArg: true, av: '5', x: '-n:5' }])])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status'), { k: 'v', splat: false }])])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status'), { k: 'o', t: 'ParenExpressionAst' }])])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('status'), { k: 'c', x: '5.5' }])])))
assert(!isReadOnlyCommand(gitTree([gitCommand([word('commit')])])))
assert(isReadOnlyCommand(gitTree([gitCommand([word('log'), { k: 's', v: '--format=%H', x: '"--format=%H"' }])])))

// E4.3.4: "Automático" asks for anything that mentions git and is not verified read-only. The mention test is a word match.
for (const text of ['git status', 'git switch x', '& git switch x', 'cmd /c git switch x', 'git.exe switch x', 'GIT commit', 'Get-ChildItem; git add .', '& "C:\\Program Files\\Git\\cmd\\git.exe" status', 'echo hola | git apply', '(git branch)', 'git']) assert(mentionsGit(text), 'Debe mencionar git: ' + text)
for (const text of ['', 'Get-ChildItem', 'Get-Content .gitignore', 'Get-Content .git/config.bak'.replace('.git/', 'x.git/'), 'Select-String github', 'Get-ChildItem digit', 'ls git-lfs', 'Get-Content gitconfig', 'Write-Output legit', 'cat a_git_b']) assert(!mentionsGit(text), 'No debe mencionar git: ' + text)

// E4.3.5: the accepted commit form is `git commit -m "<message>"` only; staging is explicit and separate.
for (const args of [['commit', '-m', 'x'], ['commit', '--message', 'x'], ['commit', '--message=x'], ['commit', '-m', 'a', '-m', 'b'], ['commit', '-m', '-x']]) assert.equal(commitArgumentsProblem(args), undefined, 'Debe admitirse: ' + args.join(' '))
for (const args of [['commit'], ['commit', '-m'], ['commit', '-m', ''], ['commit', '-m', '  '], ['commit', '-a', '-m', 'x'], ['commit', '-am', 'x'], ['commit', '--all', '-m', 'x'], ['commit', '-m', 'x', 'a.txt'], ['commit', '-m', 'x', '--', 'a.txt'],
  ['commit', '--amend', '-m', 'x'], ['commit', '--no-verify', '-m', 'x'], ['commit', '-n', '-m', 'x'], ['commit', '--allow-empty', '-m', 'x'], ['commit', '--author=a <a@a>', '-m', 'x'], ['commit', '-F', 'msg.txt'], ['commit', '-C', 'HEAD'],
  ['commit', '--fixup', 'HEAD', '-m', 'x'], ['commit', '-i', 'a.txt', '-m', 'x'], ['commit', '-o', 'a.txt', '-m', 'x'], ['commit', '--no-gpg-sign', '-m', 'x'], ['commit', '-S', '-m', 'x'], ['commit', '-e', '-m', 'x'], ['commit', '--edit', '-m', 'x'],
  ['-c', 'user.name=x', 'commit', '-m', 'x'], ['-C', '..', 'commit', '-m', 'x'], ['status'], ['commit', '-m', 'x'.repeat(4001)], ['commit', ...Array.from({ length: 11 }, () => ['-m', 'x']).flat()]]) assert(commitArgumentsProblem(args), 'Debe rechazarse: ' + args.join(' ').slice(0, 60))
// The lock after a failed or denied commit or branch change only reacts to those subcommands, not to words inside other commands.
for (const text of ['git commit -m x', 'git -c core.hooksPath=x commit -m x', 'git.exe commit -m x', 'git add .; git commit -m x', 'cmd /c git commit -m x']) assert(isCommitCommand(text), 'Commit: ' + text)
for (const text of ['git log --grep commit', 'git status', 'git add commit.txt', 'Get-Content commit.txt', 'git branch commit']) assert(!isCommitCommand(text), 'No es commit: ' + text)
for (const text of ['git switch x', 'git checkout x', 'git -C dir switch x']) assert(isBranchChangeCommand(text), 'Cambio de rama: ' + text)
for (const text of ['git log --grep checkout', 'git status', 'git branch switch']) assert(!isBranchChangeCommand(text), 'No es cambio de rama: ' + text)

if (process.platform !== 'win32') {
  console.log('E4.2: política de PowerShell de Aceptar ediciones requiere Windows.')
  process.exit(0)
}

const profile = await mkdtemp(path.join(tmpdir(), 'cas-powershell-policy-test-'))
const privateProfile = path.join(profile, 'cas-private-profile')
await mkdir(privateProfile)
const classifier = powerShellClassifier(executionProtection(privateProfile))
const readOnly = (text: string) => classifier.readOnly(text, profile, 'policy')
// Each classification starts its own PowerShell parser: run them in small parallel batches to keep the suite short.
async function expectAll(texts: readonly string[], expected: boolean, run: (text: string) => Promise<boolean>, message: string) {
  for (let i = 0; i < texts.length; i += 12) {
    const batch = texts.slice(i, i + 12)
    const results = await Promise.all(batch.map(run))
    results.forEach((result, index) => assert.equal(result, expected, message + JSON.stringify(batch[index])))
  }
}
try {
  const allowed = [
    'Get-ChildItem', 'gci -Recurse -Filter *.ts | Select-Object -First 3', 'ls', 'dir -Force', 'Get-ChildItem -Path . -Name',
    'Get-Content a.txt -TotalCount 5', 'cat a.txt', 'Get-Content a.txt | Select-String foo', 'Get-Location', 'pwd', 'Test-Path .',
    'gc a.txt | Measure-Object -Line', 'Get-ChildItem | Sort-Object -Property Name', 'Get-Item .', 'Get-ChildItem -Path:. -Recurse',
    'Get-Child`Item',
  ]
  await expectAll(allowed, true, readOnly, 'Debe permitirse: ')
  const asks = [
    '', '   ', 'New-Item -ItemType File x.txt', 'ni x.txt', 'Set-Content a.txt 1', 'Remove-Item x', 'rm x', 'Copy-Item a b', 'Move-Item a b',
    'Get-ChildItem > out.txt', 'Get-ChildItem >> out.txt', 'Get-ChildItem; Remove-Item x', 'Get-ChildItem | Remove-Item', 'Get-ChildItem $(Remove-Item x)',
    'Get-ChildItem "$(Remove-Item x)"', 'Get-Item (New-Item z)', 'Get-ChildItem -Rec', 'Get-ChildItem -Wait', 'Get-Content a.txt -Wait', 'Get-ChildItem -ErrorAction Inquire -Unknown',
    "iex 'Get-ChildItem'", 'Invoke-Expression Get-ChildItem', '& Get-ChildItem', '. Get-ChildItem', '& "C:\\Windows\\System32\\cmd.exe"', 'cmd /c dir',
    'Get-ChildItem @args', 'Get-ChildItem | ForEach-Object { Remove-Item $_ }', 'Get-ChildItem | % { 1 }', 'Get-ChildItem | Where-Object { $true }',
    '$x = Get-ChildItem', '$env:PATH', '[IO.File]::Delete("x")', '[System.IO.Directory]::GetFiles(".")', 'Get-ChildItem \\\\server\\share', 'Get-Content //server/share/a',
    'Get-ChildItem -Path:\\\\server\\share', 'Get-Content ' + path.join(privateProfile, 'cas.sqlite'), 'Get-ChildItem ' + privateProfile,
    'function Get-ChildItem { Remove-Item x }; Get-ChildItem', 'Set-Alias gci Remove-Item; gci x', 'Microsoft.PowerShell.Management\\Get-ChildItem',
    '.\\Get-ChildItem.ps1', 'Get-ChildItem &&  Get-Item .', 'Get-ChildItem |', 'Get-ChildItem; ni z', 'if ($true) { Get-ChildItem }',
    'foreach ($f in 1) { Get-ChildItem }', '@{a=1}', 'Start-Process notepad', 'Out-File a.txt', 'Get-ChildItem | Out-File a.txt', 'Write-Output 1',
    "Get-ChildItem -Filter { Remove-Item x }", 'Get-Content a.txt | Tee-Object b.txt', 'Get-Process',
  ]
  await expectAll(asks, false, readOnly, 'Debe solicitar autorización: ')
  // E4.3.3: git through the real PowerShell parser, with temporary repositories.
  const identity = { GIT_AUTHOR_NAME: 'Prueba', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'Prueba', GIT_COMMITTER_EMAIL: 'p@example.invalid' }
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, env: { ...process.env, ...identity }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const makeRepo = async (name: string) => {
    const dir = path.join(profile, name)
    await mkdir(dir)
    git(dir, 'init', '-q', '-b', 'main')
    await writeFile(path.join(dir, 'a.txt'), 'uno\n')
    git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'inicio')
    return dir
  }
  const readOnlyIn = (dir: string, text: string) => classifier.readOnly(text, dir, 'git-policy')
  const clean = await makeRepo('limpio')
  const gitAllowedCommands = ['git status', 'git status -sb', 'git status --porcelain=v2 --branch', 'git diff', 'git diff --stat', 'git diff --cached --name-only', 'git diff HEAD -- a.txt', 'git log', 'git log --oneline -n 5',
    'git log -5', 'git log --format=%H', 'git log --graph --decorate --all --oneline', 'git log --pretty=format:%h-%s', "git log '--format=%H'", 'git branch', 'git branch -a', 'git branch -vv', 'git branch --show-current',
    'git branch --list main', 'git log --oneline | Select-Object -First 3', 'git status | Select-String a.txt', 'git diff --stat | Measure-Object -Line', 'GIT status',
    // Permisos, fase 1: las consultas habituales que pidieron autorización en la validación real, y sus variantes verificables.
    'git rev-parse --abbrev-ref HEAD; git status -sb', '(Get-Location).Path; git rev-parse --abbrev-ref HEAD; git status -sb',
    'git rev-parse --abbrev-ref HEAD; git rev-parse --short HEAD; git status --short; git log --oneline -3', 'git symbolic-ref -q HEAD; git branch --show-current; git status -sb',
    'git rev-parse HEAD', 'git rev-parse --show-toplevel', 'git rev-parse --verify -q HEAD', 'git symbolic-ref --short HEAD', 'git show', 'git show HEAD --stat', 'git show HEAD:a.txt', 'git remote', 'git remote -v',
    'git remote get-url origin', 'git stash list', 'git ls-files', 'git ls-files -m -o --exclude-standard', 'git tag', 'git tag -l', 'git worktree list', 'git worktree list --porcelain', 'git config --get user.name',
    'git rev-list --count HEAD', 'git rev-list --max-count=5 HEAD', 'git describe --tags --always', 'git status 2>&1', 'git log --oneline -5 2>$null', 'cd .; git status',
    'Set-Location .; git status', 'git -C . status', 'git -C "' + clean + '" status', 'Set-Location "' + clean + '"; git status']
  await expectAll(gitAllowedCommands, true, text => readOnlyIn(clean, text), 'Debe permitirse: ')
  const gitAskCommands = ['git commit -m x', 'git add .', 'git checkout main', 'git switch main', 'git branch nueva', 'git branch -d main', 'git branch -m a b', 'git reset --hard', 'git clean -fd', 'git stash', 'git push', 'git fetch',
    'git config user.name x', 'git diff --output=salida.txt', 'git log --output=salida.txt', 'git diff --no-index a.txt b.txt', 'git -C .. status', 'git -C subcarpeta status', 'git -c core.pager=evil status', 'git --git-dir=.git status', 'git status > salida.txt',
    // Permisos, fase 1: lo que sigue sin poder verificarse como lectura.
    'git rev-parse HEAD > x.txt', 'git status 2>salida.txt', 'git status *> x.txt', 'git symbolic-ref HEAD refs/heads/otra', 'git symbolic-ref -d HEAD', 'git -C ..\\otro status', 'cd ..; git status', 'cd; git status',
    'git config --get remote.origin.url', 'git config --list', 'git config --get-all user.name', 'git tag v1', 'git tag -d v1', 'git remote add x y', 'git remote show origin', 'git remote set-url origin x', 'git stash drop', 'git stash pop',
    'git worktree remove x', 'git worktree add x', 'git worktree prune', 'git rev-parse --git-path hooks', 'git ls-files --exclude-from=x', 'git describe --broken', 'git show --output=x.txt HEAD', 'git show HEAD > x.txt',
    '(Get-Location).Path.Trim()', '(Get-Item a.txt).Delete()', '[System.IO.File]::Delete("a")', '(Get-Location).Parent', '$x = (Get-Location).Path',
    'git status; git add .', 'git status && git add .', 'git status | Out-File x.txt', 'git log --show-signature', 'git diff --ext-diff', 'git diff --textconv', 'git blame a.txt',
    'git status $(Remove-Item a.txt)', 'git log "$(Remove-Item a.txt)"', 'git status @args', 'git log -n:5', 'git log "--format=%h %s"', "git log --format='%h %s'", 'git status --%', 'git status --% --x',
    '& git status', '& "C:\\Program Files\\Git\\cmd\\git.exe" status', 'git.exe status', 'Start-Process git', 'cmd /c git status', 'function git { Remove-Item a.txt }; git status', 'Set-Alias git Remove-Item; git a.txt',
    'git log -- ..\\..\\x', 'git diff -- C:\\Windows', 'git status \\\\server\\share', 'git log -- ' + path.join(privateProfile, 'cas.sqlite'), 'git status -- ' + privateProfile]
  await expectAll(gitAskCommands, false, text => readOnlyIn(clean, text), 'Debe solicitar autorización: ')
  // Repository-controlled configuration that can run programs or leave the folder always asks, even for plain `git status`.
  const hostile: Array<[string, string[]]> = [
    ['fsmonitor', ['core.fsmonitor', 'calc.exe']], ['pager', ['core.pager', 'calc.exe']], ['external', ['diff.external', 'calc.exe']], ['textconv', ['diff.x.textconv', 'calc.exe']],
    ['diffcommand', ['diff.x.command', 'calc.exe']], ['clean', ['filter.x.clean', 'calc.exe']], ['smudge', ['filter.x.smudge', 'calc.exe']], ['ssh', ['core.sshCommand', 'calc.exe']],
    ['alias', ['alias.status', '!calc.exe']], ['signature', ['gpg.program', 'calc.exe']], ['showsig', ['log.showSignature', 'true']], ['pagerlog', ['pager.log', 'calc.exe']], ['worktree', ['core.worktree', '..']],
  ]
  for (const [name, [key, value]] of hostile) {
    const dir = await makeRepo('hostil-' + name)
    assert.equal(await readOnlyIn(dir, 'git status'), true, 'Antes de la configuración peligrosa debe permitirse: ' + name)
    git(dir, 'config', '--local', key!, value!)
    await expectAll(['git status', 'git diff', 'git log --oneline', 'git branch'], false, text => readOnlyIn(dir, text), 'La configuración ' + key + ' exige autorización: ')
  }
  // Classifying never runs repository code: a marker command configured as fsmonitor/pager/textconv must not be executed.
  const marked = await makeRepo('marcador')
  const marker = path.join(marked, 'ejecutado.txt').replace(/\\/g, '/')
  git(marked, 'config', '--local', 'core.fsmonitor', 'echo x > "' + marker + '"')
  git(marked, 'config', '--local', 'diff.x.textconv', 'echo x > "' + marker + '"')
  assert.equal(await readOnlyIn(marked, 'git status'), false)
  assert.equal(await readOnlyIn(marked, 'git diff'), false)
  await assert.rejects(readFile(marker), /ENOENT/)
  // An include file with the same key is expanded and also detected.
  const included = await makeRepo('hostil-include')
  await writeFile(path.join(included, 'extra.cfg'), '[core]\n\tfsmonitor = calc.exe\n')
  git(included, 'config', '--local', 'include.path', '../extra.cfg')
  assert.equal(await readOnlyIn(included, 'git status'), false)
  // Submodules run git inside other repositories with their own configuration.
  const modules = await makeRepo('submodulos')
  await writeFile(path.join(modules, '.gitmodules'), '[submodule "x"]\n\tpath = x\n\turl = ./x\n')
  assert.equal(await readOnlyIn(modules, 'git status'), false)
  const gitlink = await makeRepo('gitlink')
  git(gitlink, 'update-index', '--add', '--cacheinfo', '160000,' + git(gitlink, 'rev-parse', 'HEAD').trim() + ',vendor')
  assert.equal(await readOnlyIn(gitlink, 'git log --oneline'), false)
  // Folders that are not repositories: git only reports an error.
  const plain = path.join(profile, 'sin-repositorio'); await mkdir(plain)
  assert.equal(await readOnlyIn(plain, 'git status'), true)
  assert.equal(await readOnlyIn(plain, 'git commit -m x'), false)
  // E4.3.4: the rule Automático applies. Verified read-only git runs; every other mention of git asks, including indirect spellings.
  const asksInAutomatic = async (text: string) => mentionsGit(text) && !await readOnlyIn(clean, text)
  await expectAll(['git switch main', 'git checkout main', 'git checkout -b nueva', 'git switch -c nueva', 'git branch nueva', 'git commit -m x', 'git add .', 'git stash', 'git stash pop', 'git switch -f main', 'git checkout -f main',
    'git switch --discard-changes main', 'git restore a.txt', 'git reset --hard', 'git merge main', 'git rebase main', 'git push', '& git switch main', 'cmd /c git switch main', 'git.exe switch main', 'Get-ChildItem; git switch main',
    'powershell -Command "git switch main"', 'git status; git switch main', 'git log | Out-File x.txt', 'git config core.fsmonitor calc'], true, asksInAutomatic, 'Automático debe solicitar autorización: ')
  await expectAll(['git status', 'git status -sb', 'git diff --stat', 'git log --oneline -n 5', 'git branch --list', 'git branch --show-current', 'git log --oneline | Select-Object -First 3', 'Get-ChildItem', 'Get-Content a.txt', 'Get-Content .gitignore',
    'git rev-parse --abbrev-ref HEAD; git status -sb', '(Get-Location).Path; git rev-parse --abbrev-ref HEAD; git status -sb',
    'git rev-parse --abbrev-ref HEAD; git rev-parse --short HEAD; git status --short; git log --oneline -3', 'git symbolic-ref -q HEAD; git branch --show-current; git status -sb'],
    false, asksInAutomatic, 'Automático no debe solicitar autorización para lectura: ')
  // A repository with configuration that runs programs also makes Automático ask, even for status.
  const dangerous = await makeRepo('automatico-peligroso'); git(dangerous, 'config', '--local', 'core.fsmonitor', 'calc.exe')
  assert.equal(await readOnlyIn(dangerous, 'git status'), false)
  // E4.3.5: commit guard over the real parser and real repositories (identity from repository configuration, files staged separately).
  const commitReason = (dir: string, text: string) => classifier.commit(text, dir, 'commit-policy')
  const staged = await makeRepo('commit-listo')
  git(staged, 'config', '--local', 'user.name', 'Persona de Prueba'); git(staged, 'config', '--local', 'user.email', 'prueba@example.com')
  await writeFile(path.join(staged, 'b.txt'), 'nuevo\n'); git(staged, 'add', 'b.txt')
  await expectAll(['git commit -m "feat: algo"', "git commit -m 'feat: algo'", 'git commit --message "feat: algo"', 'git commit -m "titulo" -m "cuerpo"', 'git commit -m feat'], true, async text => (await commitReason(staged, text)) === undefined, 'Debe aceptarse el commit: ')
  await expectAll(['git status', 'git log --grep commit', 'git add b.txt', 'git branch commit', 'Get-Content a.txt | Select-String "git commit"', 'Set-Content -Path nota.txt -Value "git commit despues"'], true, async text => (await commitReason(staged, text)) === undefined, 'No es un commit: ')
  await expectAll(['git commit', 'git commit -a -m x', 'git commit -am x', 'git commit -m x b.txt', 'git commit -m x -- b.txt', 'git commit --amend -m x', 'git commit --no-verify -m x', 'git commit -n -m x', 'git commit --allow-empty -m x',
    'git -c user.name=x commit -m x', 'git -C . commit -m x', 'git commit -m x; git push', 'git add b.txt; git commit -m x', 'git add b.txt && git commit -m x', 'git commit -m x | Out-Null', 'git commit -m x > salida.txt', 'git commit -m $env:PATH',
    'git commit -m "$(Get-Date)"', 'git commit -m "x $env:USERNAME"', '& git commit -m x', 'cmd /c git commit -m x', 'powershell -Command "git commit -m x"', 'git.exe commit -m x', 'git commit --% -m x', 'Invoke-Expression "git commit -m x"',
    'function git { }; git commit -m x', 'git commit -m "x" `\n -a'], true, async text => !!(await commitReason(staged, text)), 'Debe rechazarse el commit: ')
  // Repository state: nothing staged, conflicts, unfinished operations and missing identity are rejected without touching anything.
  const none = await makeRepo('commit-sin-nada'); git(none, 'config', '--local', 'user.name', 'P'); git(none, 'config', '--local', 'user.email', 'p@example.com')
  assert(await commitReason(none, 'git commit -m x'))
  await writeFile(path.join(none, 'a.txt'), 'cambio sin preparar\n'); assert(await commitReason(none, 'git commit -m x'), 'Sin preparar no hay nada que confirmar')
  const noIdentity = await makeRepo('commit-sin-identidad'); git(noIdentity, 'config', '--local', 'user.name', ''); git(noIdentity, 'config', '--local', 'user.email', '')
  await writeFile(path.join(noIdentity, 'b.txt'), 'x\n'); git(noIdentity, 'add', 'b.txt')
  assert.match((await commitReason(noIdentity, 'git commit -m x')) ?? '', /identidad/)
  const merging = await makeRepo('commit-merge'); git(merging, 'config', '--local', 'user.name', 'P'); git(merging, 'config', '--local', 'user.email', 'p@example.com')
  git(merging, 'checkout', '-q', '-b', 'lado'); await writeFile(path.join(merging, 'a.txt'), 'lado\n'); git(merging, 'commit', '-q', '-am', 'lado')
  git(merging, 'checkout', '-q', 'main'); await writeFile(path.join(merging, 'a.txt'), 'main\n'); git(merging, 'commit', '-q', '-am', 'main')
  try { git(merging, 'merge', 'lado') } catch { /* Conflict expected. */ }
  assert.match((await commitReason(merging, 'git commit -m x')) ?? '', /merge/)
  const outside = path.join(profile, 'commit-no-repo'); await mkdir(outside)
  assert(await commitReason(outside, 'git commit -m x'))
  // The classification itself never committed: one commit in each repository, with the staged file still staged.
  assert.equal(git(staged, 'rev-list', '--count', 'HEAD').trim(), '1'); assert.equal(git(staged, 'diff', '--cached', '--name-only').trim(), 'b.txt')
  // Commands never ran: the repository is unchanged.
  assert.equal(git(clean, 'status', '--porcelain').trim(), '')
  assert.equal(git(clean, 'rev-list', '--count', 'HEAD').trim(), '1')
  // A failed or interrupted classification always asks.
  assert.equal(await powerShellClassifier(executionProtection(privateProfile), 1).readOnly('Get-ChildItem', profile, 'timeout'), false)
  const aborted = new AbortController(); aborted.abort()
  assert.equal(await classifier.readOnly('Get-ChildItem', profile, 'aborted', aborted.signal), false)
  const closing = powerShellClassifier(executionProtection(privateProfile))
  closing.shutdown()
  assert.equal(await closing.readOnly('Get-ChildItem', profile, 'closed'), false)
  console.log('E4.2: política de PowerShell de Aceptar ediciones con el analizador nativo OK (' + allowed.length + ' permitidos, ' + asks.length + ' con autorización). E4.3.5: guardia de commits OK. E4.3.3: git de solo lectura OK (' + gitAllowedCommands.length + ' permitidos, ' + gitAskCommands.length + ' con autorización, ' + hostile.length + ' configuraciones peligrosas).')
} finally {
  classifier.shutdown()
  await rm(profile, { recursive: true, force: true })
}
