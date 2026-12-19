import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { executionProtection } from '../electron/execution-protection'
import { resolveGitExecutable } from '../electron/git-executable'
import { hookBaselines, hookState } from '../electron/git-hooks'
import { repositoryAllowsAgentRead } from '../electron/git-read-policy'

// Permisos, paridad: which hooks may run unattended, and which reads a hook configuration still blocks. Real Git, temporary repositories.
const base = realpathSync(await mkdtemp(path.join(tmpdir(), 'cas-git-hooks-')))
const protection = executionProtection(path.join(base, 'perfil'))
const executable = resolveGitExecutable()!
assert(executable)
const repo = (name: string) => { const dir = path.join(base, name); mkdirSync(dir); execFileSync(executable, ['init', '-q'], { cwd: dir }); return dir }
const git = (cwd: string, ...args: string[]) => execFileSync(executable, args, { cwd, encoding: 'utf8' })
const put = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text) }
const state = (cwd: string) => hookState(executable, protection, cwd)
const reads = (cwd: string) => repositoryAllowsAgentRead(protection, cwd, undefined, executable)
const PASS = '#!/bin/sh\nexit 0\n'

try {
  const known = hookBaselines()
  const problem = async (cwd: string) => known.problem(await state(cwd))
  const open = async (cwd: string) => known.observe(await state(cwd))

  // A hook that was there before the agent acted is trusted; one that changes or appears later is not.
  const plain = repo('propio'); put(path.join(plain, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n'); await open(plain)
  assert.equal(await problem(plain), undefined, 'Un hook preexistente, aunque rechace, no pide autorización')
  put(path.join(plain, '.git', 'hooks', 'pre-commit'), PASS); assert.match((await problem(plain))!, /cambiaron/)
  await open(plain); assert.match((await problem(plain))!, /cambiaron/, 'Volver a observar no vuelve a confiar')
  put(path.join(plain, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n'); assert.equal(await problem(plain), undefined, 'Restaurado')
  put(path.join(plain, '.git', 'hooks', 'post-commit'), PASS); assert.match((await problem(plain))!, /cambiaron|aparecieron/)
  const empty = repo('sin-hooks'); await open(empty); assert.equal(await problem(empty), undefined)
  put(path.join(empty, '.git', 'hooks', 'pre-commit'), PASS); assert.match((await problem(empty))!, /aparecieron/)
  const unseen = repo('nunca-visto'); put(path.join(unseen, '.git', 'hooks', 'pre-commit'), PASS); assert((await problem(unseen)), 'Sin observación previa no se confía')
  assert.match(known.problem(undefined)!, /verificar/)

  // Risk: a hook that reaches a remote or the network, and hooks outside the repository. Comments do not count.
  for (const [name, text] of [['push', 'git push origin main\n'], ['curl', 'curl example.com\n'], ['red', 'wget http://x\n'], ['deploy', 'npm run deploy\n']] as const) {
    const risky = repo('riesgo-' + name); put(path.join(risky, '.git', 'hooks', 'post-commit'), '#!/bin/sh\n' + text); await open(risky)
    assert.match((await problem(risky))!, /red o un remoto/, name)
  }
  const commented = repo('comentario'); put(path.join(commented, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\n# ver https://example.com\nexit 0\n'); await open(commented); assert.equal(await problem(commented), undefined)
  const outside = path.join(base, 'hooks-externos'); put(path.join(outside, 'pre-commit'), PASS)
  const external = repo('externo'); git(external, 'config', 'core.hooksPath', outside); await open(external); assert.match((await problem(external))!, /fuera del repositorio/)

  // Husky: stubs in `.husky/_`, the user's hooks beside them; both are watched. Pointing Git elsewhere later is a change too.
  const husky = repo('husky'); git(husky, 'config', 'core.hooksPath', '.husky/_')
  put(path.join(husky, '.husky', '_', 'pre-commit'), '#!/usr/bin/env sh\n. "$(dirname "$0")/h"\n'); put(path.join(husky, '.husky', 'pre-commit'), 'npm test\n'); await open(husky)
  assert.equal(await problem(husky), undefined)
  put(path.join(husky, '.husky', 'pre-commit'), 'npm test\nnode x.js\n'); assert.match((await problem(husky))!, /cambiaron/)
  put(path.join(husky, '.husky', 'pre-commit'), 'npm test\n'); assert.equal(await problem(husky), undefined)
  git(husky, 'config', 'core.hooksPath', 'otros'); put(path.join(husky, 'otros', 'pre-commit'), PASS); assert(await problem(husky))

  // Reads: `core.hooksPath` alone starts nothing; a `post-index-change` hook does.
  assert.equal(await reads(husky), true); git(husky, 'config', 'core.hooksPath', '.husky/_'); assert.equal(await reads(husky), true); assert.equal(await reads(external), true)
  put(path.join(husky, '.husky', '_', 'post-index-change'), PASS); assert.equal(await reads(husky), false)
  put(path.join(plain, '.git', 'hooks', 'post-index-change'), PASS); assert.equal(await reads(plain), false)
  git(empty, 'config', 'core.fsmonitor', 'x'); assert.equal(await reads(empty), false, 'La configuración que ejecuta programas sigue bloqueando')
  console.log('Permisos: hooks confiables (preexistentes, sin red ni remotos, dentro del repositorio, sin cambios) y lecturas con core.hooksPath OK.')
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
