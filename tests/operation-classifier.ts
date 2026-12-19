import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { linkSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileShield } from '../electron/effective-scopes'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { gitMetadataGuard } from '../electron/git-metadata'
import { classifyOperation, type OperationClass, type OperationScope } from '../electron/operation-classifier'
import { powerShellClassifier } from '../electron/powershell-policy'

// Permisos 2.1: adversarial checks of the operation classifier over PowerShell's real parser and real Local and Worktree repositories.
const gitExe = resolveGitExecutable()
assert(gitExe, 'Las pruebas necesitan Git instalado.')
const base = realpathSync(await mkdtemp(path.join(tmpdir(), 'cas-operation-classifier-')))
const profile = path.join(base, 'cas-private-profile')
mkdirSync(profile)
const protection = executionProtection(profile)
const parser = powerShellClassifier(protection)
const identity = { GIT_AUTHOR_NAME: 'CAS', GIT_AUTHOR_EMAIL: 'cas@example.invalid', GIT_COMMITTER_NAME: 'CAS', GIT_COMMITTER_EMAIL: 'cas@example.invalid' }
const git = (cwd: string, ...args: string[]) => execFileSync(gitExe!, ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...identity } })

try {
  const repo = path.join(base, 'repo')
  mkdirSync(path.join(repo, 'sub'), { recursive: true }); mkdirSync(path.join(repo, 'vacio')); mkdirSync(path.join(repo, 'lleno')); mkdirSync(path.join(repo, 'otro-lugar'))
  writeFileSync(path.join(repo, 'a.txt'), 'a\n'); writeFileSync(path.join(repo, 'sub', 'b.txt'), 'b\n'); writeFileSync(path.join(repo, 'lleno', 'x.txt'), 'x\n'); writeFileSync(path.join(repo, 'extra.gitconfig'), '[user]\n\tname = CAS\n')
  git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'inicial')
  git(repo, 'config', '--local', 'core.hooksPath', '.githooks'); git(repo, 'config', '--local', 'include.path', '../extra.gitconfig')
  const outside = path.join(base, 'fuera'); mkdirSync(outside); writeFileSync(path.join(outside, 'secreto.txt'), 's\n')
  symlinkSync(outside, path.join(repo, 'enlace'), 'junction')
  writeFileSync(path.join(repo, 'dos-nombres.txt'), 'd\n'); linkSync(path.join(repo, 'dos-nombres.txt'), path.join(repo, 'alias-duro.txt'))
  // A real CAS-style worktree: its own directory, the pointer file and the shared administrative directory.
  const wt = path.join(repo, '.cas', 'worktrees', 'wt-aaaaaaaaaa')
  mkdirSync(path.dirname(wt), { recursive: true })
  git(repo, 'worktree', 'add', '-q', '-b', 'cas/wt-aaaaaaaaaa', wt)

  const scopeFor = async (cwd: string, worktrees: string[]): Promise<OperationScope> => {
    const shield = fileShield(worktrees, await gitMetadataGuard([cwd], protection))
    return {
      cwd, roots: [cwd], reserved: target => { try { return shield.blocked(target) || shield.protectedForWrite(target) || protection.protectedPath(target) } catch { return true } },
      readOnly: { isProtected: value => { try { return protection.protectedPath(path.resolve(cwd, value)) } catch { return true } }, sameDirectory: value => !!value && path.resolve(cwd, value).toLowerCase() === cwd.toLowerCase() },
    }
  }
  const classify = async (scope: OperationScope, command: string) => classifyOperation(await parser.parseCommand(command, 'clasificador', undefined), scope)
  const expectAll = async (scope: OperationScope, cases: Array<[OperationClass, string[]]>, label: string) => {
    const jobs = cases.flatMap(([expected, commands]) => commands.map(command => ({ expected, command })))
    for (let i = 0; i < jobs.length; i += 6) {
      await Promise.all(jobs.slice(i, i + 6).map(async ({ expected, command }) => {
        const result = await classify(scope, command)
        assert.equal(result.class, expected, `${label}: «${command}» → ${result.class} (${result.reason}), se esperaba ${expected}`)
      }))
    }
    return jobs.length
  }
  const hasNpm = (() => { try { execFileSync('where.exe', ['npm'], { stdio: 'ignore' }); return true } catch { return false } })()

  const cases = (cwd: string): Array<[OperationClass, string[]]> => [
    ['R', ['git status', 'Get-ChildItem', '(Get-Location).Path; git rev-parse --abbrev-ref HEAD; git status -sb', 'git log --oneline -3 2>&1', 'Get-Content a.txt']],
    ['E', ['Set-Content -Path nuevo.txt -Value hola', 'Set-Content a.txt hola', "'fijo' | Set-Content nuevo2.txt", 'Add-Content a.txt hola', 'Out-File -FilePath nuevo3.txt -Encoding utf8', 'git log --oneline | Out-File log.txt',
      'New-Item -ItemType Directory -Path nuevodir', 'New-Item -Path n.txt -ItemType File', 'ni nuevo4.txt', 'sc nuevo5.txt hola', 'Copy-Item a.txt copia.txt', 'Move-Item a.txt movido.txt', 'Rename-Item a.txt nuevo-nombre.txt',
      'git status > salida.txt', 'git status >> salida.txt', 'git status 2>&1 > salida2.txt', 'Set-Content sub/dentro.txt hola', 'Set-Content ".\\sub\\dentro2.txt" hola', 'Set-Content -LiteralPath nuevo6.txt -Value x']],
    ['B', ['Remove-Item a.txt', 'rm a.txt', 'del sub/b.txt', 'Remove-Item vacio', 'ri a.txt']],
    ['X', ['Remove-Item lleno', 'Remove-Item -Recurse sub', 'Remove-Item sub -Recurse', 'git reset --hard', 'git reset HEAD', 'git clean -fd', 'git restore a.txt', 'git checkout main', 'git checkout -- a.txt', 'git checkout a.txt',
      'git branch -D x', 'git branch -d x', 'git branch -m a b', 'git stash', 'git stash drop', 'git push --force', 'git push -f origin main', 'git worktree remove x', 'git worktree add x', 'git tag v1', 'git rebase main', 'git merge main',
      'git cherry-pick HEAD', 'git config user.name x', 'git rm a.txt']],
    ['G1', ['git add a.txt', 'git add a.txt sub/b.txt', 'git add -- a.txt', 'git commit -m "mensaje"', 'git switch main', 'git switch -c nueva', 'git switch -c nueva main', 'git checkout -b n1', 'git checkout -b n2 main', 'git branch nueva']],
    ['G2', ['git push', 'git push origin main', 'git pull', 'git fetch', 'git fetch --all', 'git clone x y', 'git remote add x y', 'git remote set-url origin z', 'git ls-remote origin', ...(hasNpm ? ['npm publish'] : [])]],
    ['O', [`Remove-Item ..\\fuera.txt`, 'Set-Content C:\\Windows\\x.txt a', 'Set-Content \\\\servidor\\recurso\\x a', 'Remove-Item Env:PATH', 'Remove-Item HKCU:\\Software\\x', 'Remove-Item Function:x', 'Set-Content Variable:x 1',
      'Set-Content a.txt:flujo x', 'Set-Content ~\\x a', 'Set-Content NUL x', 'Set-Content con.txt x', 'Set-Content \\\\?\\C:\\x a', 'Set-Content ..\\x a', 'Set-Content enlace\\x.txt a', 'Remove-Item enlace', 'Invoke-WebRequest https://example.com',
      'curl https://example.com', 'iwr https://example.com', 'Start-Process notepad', 'Invoke-Expression "ls"', 'git -C .. status', 'git -C otro-lugar commit -m x', `Set-Content "${path.join(outside, 'secreto.txt')}" x`, `Remove-Item "${path.join(outside, 'secreto.txt')}"`,
      `git status > "${path.join(outside, 'redir.txt')}"`, 'git status > enlace\\x.txt']],
    ['P', ['Set-Content .git\\hooks\\pre-commit x', 'Set-Content .GIT\\config x', 'Set-Content .git/HEAD x', 'Remove-Item .git\\HEAD', 'Set-Content .githooks\\pre-commit x', 'Set-Content .GITHOOKS\\pre-commit x', 'Set-Content extra.gitconfig x',
      'git status > .git\\x', 'git status > .githooks\\x', 'Move-Item sub\\b.txt .git\\x', 'Copy-Item .git\\config c.txt', 'New-Item .git\\hooks\\post-commit', 'Add-Content .git\\info\\exclude x', 'git add .git\\config', 'Rename-Item sub\\b.txt .git',
      'Set-Content sub\\.git\\hooks\\x x']],
    ['U', ['Remove-Item *.txt', 'Remove-Item a.txt -Force', 'Remove-Item -Rec lleno', 'rm -r sub', 'Set-Content $x hola', 'Set-Content a.txt $y', '$x = 1', 'Get-ChildItem | ForEach-Object { Remove-Item $_ }', 'node x.js', 'python x.py', '& .\\x.ps1',
      'Set-Content -Pa a.txt x', 'Set-Content a.txt (Get-Content sub/b.txt)', 'New-Item -ItemType SymbolicLink -Path l -Value x', 'New-Item -ItemType Junction -Path l -Value x', 'New-Item a.txt', 'New-Item -Force -Path n.txt',
      'Copy-Item a.txt sub/b.txt', 'Move-Item sub/b.txt a.txt', 'Rename-Item a.txt sub\\b.txt', 'Rename-Item a.txt b.txt; Remove-Item *', 'git add .', 'git add -A', 'git add -u', 'git add :/', 'git add *.txt', 'git add', 'git commit -am x',
      'git commit --amend -m x', 'git commit --no-verify -m x', 'git switch -f main', 'git switch --discard-changes main', 'git switch --detach main', 'mkdir nuevadir', 'Set-Content GIT~1\\config x', 'Set-Content .git.\\config x',
      'Set-Content "a.txt " x', 'Set-Content a.txt.  x', 'Set-Content dos-nombres.txt x', 'Set-Content alias-duro.txt x', 'Remove-Item alias-duro.txt', 'Remove-Item inexistente.txt', 'Set-Content sub x', 'Set-Content a.txt\\dentro x',
      'Set-Content nuevo.txt x; $z = 1', 'Set-Content a.txt "$(Remove-Item b.txt)"', "Set-Content a.txt 'x' @args", '. .\\script.ps1', 'Set-Alias git Remove-Item; git a.txt', 'function Set-Content { }; Set-Content a.txt x', 'cmd /c del a.txt', 'powershell -Command "Remove-Item a.txt"',
      'git status; Remove-Item *', '(Get-Item a.txt).Delete()', '[System.IO.File]::Delete("a.txt")', 'Set-Content ($env:TEMP + "\\x") a', 'Get-Content a.txt | Set-Content (Get-Location).Path', 'unknowncmd arg']],
    ...(hasNpm ? [['T', ['npm test', 'npm run build', 'npm run lint -- --fix']], ['I', ['npm install', 'npm ci', 'npm i left-pad', 'npx cowsay hola']]] as Array<[OperationClass, string[]]> : []),
  ]

  // ---- Local ----
  const local = await scopeFor(repo, [])
  const count = await expectAll(local, cases(repo), 'Local')
  // Effects are the proven ones, with real paths.
  const created = await classify(local, 'Set-Content nuevo.txt hola')
  assert.deepEqual(created.effects, [{ kind: 'create', path: path.join(repo, 'nuevo.txt') }])
  assert.deepEqual((await classify(local, 'Remove-Item a.txt')).effects, [{ kind: 'delete', path: path.join(repo, 'a.txt') }])
  assert.deepEqual((await classify(local, 'Move-Item a.txt movido.txt')).effects, [{ kind: 'move', path: path.join(repo, 'a.txt') }, { kind: 'create', path: path.join(repo, 'movido.txt') }])
  assert.deepEqual((await classify(local, 'git status > salida.txt')).effects, [{ kind: 'create', path: path.join(repo, 'salida.txt') }])
  // The most restrictive part wins, in any order, and a reserved path can never be diluted by safe parts.
  for (const [expected, command] of [['G2', 'Set-Content a.txt x; git push'], ['G2', 'git push; Set-Content a.txt x'], ['B', 'git status; Remove-Item a.txt'], ['O', 'Get-ChildItem; Set-Content ..\\x y'],
    ['P', 'Set-Content a.txt x; Set-Content .git\\config y'], ['P', 'git add a.txt; git commit -m x; Set-Content .githooks\\pre-commit x'], ['X', 'Remove-Item a.txt; Remove-Item -Recurse sub'], ['U', 'git status; node x.js']] as const) {
    assert.equal((await classify(local, command)).class, expected, command)
  }
  // Parser unavailable or a hostile tree is never anything but unknown.
  assert.equal(classifyOperation(undefined, local).class, 'U')
  assert.equal(classifyOperation({ errors: 1, types: [], commands: [] }, local).class, 'U')
  assert.equal(classifyOperation({ errors: 0, types: ['ScriptBlockAst', 'WhileStatementAst'], commands: [{ name: 'Get-ChildItem', op: 'Unknown', elements: [] }] }, local).class, 'U')

  // ---- Worktree: the same rules over the effective directory; the original repository is outside the environment ----
  mkdirSync(path.join(wt, 'vacio'))
  const worktree = await scopeFor(wt, [wt])
  const wtCases = cases(wt).map(([cls, commands]): [OperationClass, string[]] => [cls, commands.filter(command => !/enlace|alias-duro|dos-nombres|otro-lugar|\.githooks|extra\.gitconfig/i.test(command))])
  const wtCount = await expectAll(worktree, wtCases, 'Worktree')
  await expectAll(worktree, [
    ['P', ['Set-Content .git x', 'Remove-Item .git', 'Set-Content .git\\hooks\\pre-commit x', 'Set-Content .githooks\\pre-commit x', 'Set-Content .GIT x']],
    ['O', [`Set-Content "${path.join(repo, 'a.txt')}" x`, `Remove-Item "${path.join(repo, 'a.txt')}"`, `git status > "${path.join(repo, 'salida.txt')}"`, 'Set-Content ..\\..\\..\\a.txt x', `Set-Content "${path.join(repo, '.cas', 'worktrees', 'wt-bbbbbbbbbb', 'x.txt')}" x`]],
    ['E', ['Set-Content a.txt "en el worktree"', 'Set-Content nuevo-en-worktree.txt x']],
  ], 'Worktree (aislamiento del original)')
  // The administrative directory and the shared metadata of the repository are registered for the worktree too.
  const guard = await gitMetadataGuard([wt], protection)
  assert(guard.covers(path.join(repo, '.git', 'worktrees', 'wt-aaaaaaaaaa', 'hooks', 'x')) && guard.covers(path.join(repo, '.git', 'hooks', 'x')) && guard.covers(path.join(wt, '.githooks', 'x')), JSON.stringify(guard.paths))

  console.log(`Permisos 2.1: clasificador de operaciones (R, E, B, G1, T, I, G2, X, O, U, P) con el analizador real: ${count} comandos en Local y ${wtCount} en Worktree, efectos, combinación por el más restrictivo y árboles hostiles OK.`)
} finally {
  parser.shutdown()
  await rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
