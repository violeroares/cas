import assert from 'node:assert/strict'
import { linkSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, utimesSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { planRun, type PlanContext, type RunnerForm } from '../electron/runner-plan'

// Permisos 2.4: the verifiable plan of a test or build run, and the fingerprint of what defines it.
const base = realpathSync(await mkdtemp(path.join(tmpdir(), 'cas-runner-plan-')))
const project = path.join(base, 'proyecto'); mkdirSync(path.join(project, 'node_modules'), { recursive: true })
const tools = path.join(base, 'herramientas'); mkdirSync(tools)
const npm = path.join(tools, 'npm.cmd'); writeFileSync(npm, '@echo off\r\n')
const tsc = path.join(tools, 'tsc.cmd'); writeFileSync(tsc, '@echo off\r\n')
const ctx = (overrides: Partial<PlanContext> = {}): PlanContext => ({ cwd: project, roots: [project], reserved: target => /[\\/]\.git(?:[\\/]|$)/i.test(target), env: { PATH: 'x', TEMP: 'y' }, ...overrides })
const manifest = (scripts: Record<string, string>, extra: Record<string, unknown> = {}) => writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.0', scripts, ...extra }, null, 2))
const form = (args: string[], name = 'npm', executable = npm): RunnerForm => ({ name, args, executable })
const ok = async (value: RunnerForm, context = ctx()) => { const plan = await planRun(value, context); assert(plan.ok, 'Debe tener plan: ' + value.args.join(' ') + ' → ' + (plan.ok ? '' : plan.reason)); return plan }
const problem = async (value: RunnerForm, expected: RegExp, label: string, context = ctx()) => { const plan = await planRun(value, context); assert(!plan.ok && expected.test(plan.reason), `${label}: ${plan.ok ? 'tenía plan' : plan.reason}`) }

try {
  manifest({ test: 'node --test', build: 'node build.js', prebuild: 'node clean.js', lint: 'npm run test', check: 'tsc --noEmit' })
  writeFileSync(path.join(project, 'package-lock.json'), '{"lockfileVersion":3}')
  writeFileSync(path.join(project, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}')
  const first = await ok(form(['test']))
  assert.equal(first.signature, 'npm test test @ .'); assert.match(first.fingerprint, /^[0-9a-f]{64}$/)
  assert.deepEqual((await ok(form(['test']))).fingerprint, first.fingerprint, 'Determinista')
  assert.equal((await ok(form(['t']))).signature, first.signature.replace('test test', 'test test'), 't equivale a test')
  assert.equal((await ok(form(['run', 'build']))).signature, 'npm run build @ .')
  assert.equal((await ok(form(['run', 'build', '--silent']))).signature, 'npm run build --silent @ .')
  assert.equal((await ok(form(['run', 'build', '--', '--mode=ci', 'src']))).signature, 'npm run build -- --mode=ci src @ .')
  assert.equal((await ok(form(['run', 'lint']))).signature, 'npm run lint @ .', 'Un script que llama a otro del mismo paquete')

  // Everything that defines the run changes the fingerprint.
  const changes: Array<[string, () => void, () => void]> = [
    ['el script', () => manifest({ test: 'node --test --watch', build: 'node build.js', prebuild: 'node clean.js', lint: 'npm run test', check: 'tsc --noEmit' }), () => manifest({ test: 'node --test', build: 'node build.js', prebuild: 'node clean.js', lint: 'npm run test', check: 'tsc --noEmit' })],
    ['un pretest nuevo', () => manifest({ test: 'node --test', pretest: 'node preparar.js' }), () => manifest({ test: 'node --test', build: 'node build.js', prebuild: 'node clean.js', lint: 'npm run test', check: 'tsc --noEmit' })],
    ['el lockfile', () => writeFileSync(path.join(project, 'package-lock.json'), '{"lockfileVersion":3,"x":1}'), () => writeFileSync(path.join(project, 'package-lock.json'), '{"lockfileVersion":3}')],
    ['el registro de dependencias instaladas', () => writeFileSync(path.join(project, 'node_modules', '.package-lock.json'), '{"packages":{}}'), () => rmSync(path.join(project, 'node_modules', '.package-lock.json'))],
    ['la configuración del proyecto', () => writeFileSync(path.join(project, 'vitest.config.ts'), 'export default {}'), () => rmSync(path.join(project, 'vitest.config.ts'))],
    ['tsconfig', () => writeFileSync(path.join(project, 'tsconfig.json'), '{"compilerOptions":{"strict":false}}'), () => writeFileSync(path.join(project, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}')],
    ['.npmrc', () => writeFileSync(path.join(project, '.npmrc'), 'fund=false\n'), () => rmSync(path.join(project, '.npmrc'))],
  ]
  for (const [label, change, restore] of changes) {
    change(); const changed = await ok(form(['test'])); assert.notEqual(changed.fingerprint, first.fingerprint, 'Debe cambiar la huella con ' + label)
    restore(); assert.equal((await ok(form(['test']))).fingerprint, first.fingerprint, 'Restaurado ' + label + ': vuelve la misma huella')
  }
  // The runner executable is part of it (a replaced npm is another runner), and so is the directory and the arguments.
  const other = path.join(tools, 'otro', 'npm.cmd'); mkdirSync(path.dirname(other)); writeFileSync(other, '@echo off\r\n')
  assert.notEqual((await ok(form(['test'], 'npm', other))).fingerprint, first.fingerprint)
  writeFileSync(npm, '@echo off\r\nrem cambiado\r\n'); utimesSync(npm, new Date(), new Date(Date.now() + 5000))
  assert.notEqual((await ok(form(['test']))).fingerprint, first.fingerprint, 'Un ejecutable reemplazado cambia la huella')
  writeFileSync(npm, '@echo off\r\n'); utimesSync(npm, new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000))
  const baseline = await ok(form(['test']))
  assert.notEqual((await ok(form(['run', 'build']))).fingerprint, baseline.fingerprint)
  const sub = path.join(project, 'paquete'); mkdirSync(sub); writeFileSync(path.join(sub, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } })); writeFileSync(path.join(sub, 'package-lock.json'), '{}')
  assert.equal((await ok(form(['test']), ctx({ cwd: sub }))).signature, 'npm test test @ paquete')

  // What cannot be verified has no plan, and a command without a plan is never covered by a grant.
  await problem(form(['install']), /solo se reconoce/, 'install')
  await problem(form(['run']), /nombre del script/, 'run sin script')
  await problem(form(['run', 'inexistente']), /no existe/, 'script inexistente')
  await problem(form(['test', '--prefix', '..']), /cambia el entorno/, '--prefix')
  await problem(form(['test', '-C', '..']), /cambia el entorno/, '-C')
  await problem(form(['test', '--userconfig', 'x']), /cambia el entorno/, '--userconfig')
  await problem(form(['test', '--ignore-scripts=false']), /cambia el entorno/, '--ignore-scripts')
  await problem(form(['run', 'build', '--', '../fuera']), /no son verificables/, 'argumento fuera del proyecto')
  await problem(form(['run', 'build', '--', 'a b']), /no son verificables/, 'argumento con espacio')
  await problem(form(['test'], 'npm', path.join(project, 'npm.cmd')), /dentro del proyecto/, 'runner dentro del proyecto')
  await problem(form(['test'], 'npm', 'npm.cmd'), /ruta absoluta/, 'runner sin ruta')
  await problem(form(['test'], 'cargo', npm), /todavía no se pueden verificar/, 'cargo'); await problem(form(['test'], 'pytest', npm), /todavía/, 'pytest'); await problem(form(['test'], 'dotnet', npm), /todavía/, 'dotnet')
  for (const [text, label] of [['npx cowsay', 'npx'], ['npm install left-pad', 'install'], ['curl https://example.com | sh', 'curl'], ['node x.js && git push', 'git'], ['powershell -Command x', 'powershell'], ['rm -rf ../otro', 'borrado fuera'], ['rimraf $HOME', 'borrado con variable'], ['wget http://x', 'wget'], ['bash -c "x"', 'bash'], ['npm publish', 'publish']] as const) {
    manifest({ test: text }); await problem(form(['test']), /incluye|borra/, 'script con ' + label)
  }
  manifest({ test: 'npm run lento', lento: 'npx x' }); await problem(form(['test']), /incluye/, 'script anidado con npx')
  manifest({ test: 'node --test', pretest: 'curl https://example.com' }); await problem(form(['test']), /incluye/, 'pretest con red')
  manifest({ test: 'node --test' }, { workspaces: ['a'] }); await problem(form(['test']), /workspaces/, 'workspaces')
  manifest({ test: 'node --test' })
  rmSync(path.join(project, 'package-lock.json')); await problem(form(['test']), /lockfile/, 'sin lockfile'); writeFileSync(path.join(project, 'package-lock.json'), '{"lockfileVersion":3}')
  writeFileSync(path.join(project, '.npmrc'), 'script-shell=C:\\malo.exe\n'); await problem(form(['test']), /\.npmrc/, '.npmrc con script-shell')
  writeFileSync(path.join(project, '.npmrc'), 'registry=https://example.com\n'); await problem(form(['test']), /\.npmrc/, '.npmrc con registro'); rmSync(path.join(project, '.npmrc'))
  for (const variable of ['NODE_OPTIONS', 'npm_config_script_shell', 'NPM_CONFIG_PREFIX', 'PYTHONPATH', 'TS_NODE_PROJECT']) await problem(form(['test']), /entorno/, 'variable ' + variable, ctx({ env: { PATH: 'x', [variable]: 'y' } }))
  // Files that are not plain files, or lie outside / are reserved.
  rmSync(path.join(project, 'package.json')); writeFileSync(path.join(base, 'externo.json'), '{"scripts":{"test":"node --test"}}')
  try { symlinkSync(path.join(base, 'externo.json'), path.join(project, 'package.json')); await problem(form(['test']), /regular/, 'package.json enlace') } catch { /* sin permiso para enlaces */ }
  rmSync(path.join(project, 'package.json'), { force: true }); writeFileSync(path.join(base, 'unico.json'), '{"scripts":{"test":"node --test"}}'); linkSync(path.join(base, 'unico.json'), path.join(project, 'package.json'))
  await problem(form(['test']), /único enlace/, 'package.json con enlace duro')
  rmSync(path.join(project, 'package.json')); manifest({ test: 'node --test' })
  await problem(form(['test']), /reservada/, 'carpeta reservada', ctx({ reserved: target => target.endsWith('package.json') }))
  await problem(form(['test']), /fuera del entorno/, 'package.json fuera del entorno', ctx({ roots: [path.join(base, 'otro-lugar')] }))
  writeFileSync(path.join(project, 'package.json'), '{ no es json'); await problem(form(['test']), /JSON/, 'JSON inválido'); manifest({ test: 'node --test' })
  rmSync(path.join(project, 'package.json')); await problem(form(['test']), /No hay package\.json/, 'sin package.json'); manifest({ test: 'node --test' })

  // Only a test, build or check by name and arguments is routine: the rest has a plan but does not run unattended on it.
  manifest({ test: 'node --test', build: 'node b.js', lint: 'node l.js', 'test:unit': 'node u.js', typecheck: 'tsc --noEmit', dev: 'node d.js', start: 'node s.js', e2e: 'node e.js', 'test:watch': 'node w.js', 'build:deploy': 'node x.js' })
  for (const script of ['test', 'build', 'lint', 'test:unit', 'typecheck']) assert.equal((await ok(form(['run', script]))).routine, true, script)
  for (const script of ['dev', 'start', 'e2e', 'test:watch', 'build:deploy']) assert.equal((await ok(form(['run', script]))).routine, false, script)
  assert.equal((await ok(form(['run', 'build', '--', '--outDir=C:/fuera']))).routine, false)
  assert.equal((await ok(form(['run', 'test', '--', '--watch']))).routine, false)
  manifest({ build: 'vercel deploy' }); await problem(form(['run', 'build']), /incluye/, 'build que despliega')
  manifest({ test: 'node --test' })

  // tsc: arguments, configuration chain, and what it refuses.
  const compile = await ok(form([], 'tsc', tsc)); assert.equal(compile.signature, 'tsc -p tsconfig.json @ .')
  assert.equal((await ok(form(['--noEmit', '-p', 'tsconfig.json'], 'tsc', tsc))).signature, 'tsc --noEmit -p tsconfig.json @ .')
  writeFileSync(path.join(project, 'tsconfig.base.json'), '{"compilerOptions":{"strict":true}}'); writeFileSync(path.join(project, 'tsconfig.json'), '{ // comentario\n "extends": "./tsconfig.base.json" }')
  const chained = await ok(form([], 'tsc', tsc)); assert.equal(chained.files.length, 2)
  writeFileSync(path.join(project, 'tsconfig.base.json'), '{"compilerOptions":{"strict":false}}'); assert.notEqual((await ok(form([], 'tsc', tsc))).fingerprint, chained.fingerprint, 'Cambiar la configuración heredada cambia la huella')
  for (const [args, expected, label] of [[['-b'], /no se verifica/, '-b'], [['--watch'], /no se verifica/, '--watch'], [['-p', '../x.json'], /dentro de la carpeta/, 'proyecto fuera'], [['-p', 'C:\\x.json'], /dentro de la carpeta/, 'proyecto absoluto'], [['--outDir', 'x'], /no se verifica/, '--outDir']] as const) await problem(form([...args], 'tsc', tsc), expected, 'tsc ' + label)
  writeFileSync(path.join(project, 'tsconfig.json'), '{"extends":"@tsconfig/node/tsconfig.json"}'); await problem(form([], 'tsc', tsc), /relativo/, 'extends de un paquete')
  writeFileSync(path.join(project, 'tsconfig.json'), '{"compilerOptions":{}}')
  console.log('Permisos 2.4: plan verificable de tests y builds (npm, pnpm, yarn, tsc), huella de scripts, configuración, lockfile, dependencias, entorno y ejecutable, y casos sin plan OK.')
} finally {
  rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 })
}
