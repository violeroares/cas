import { spawnSync } from 'node:child_process'
import path from 'node:path'

if (process.platform === 'win32') {
  const vswhere = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  const found = spawnSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-find', 'VC\\Auxiliary\\Build\\vcvarsall.bat'], { encoding: 'utf8', windowsHide: true })
  const vcvars = found.stdout?.trim().split(/\r?\n/)[0]
  if (found.status !== 0 || !vcvars) throw new Error('Se requiere MSVC Build Tools para compilar el supervisor de Windows.')
  const arch = process.arch === 'arm64' ? 'x64_arm64' : process.arch === 'ia32' ? 'x86' : 'x64'
  const command = `call "${vcvars}" ${arch} >nul && cl /nologo /std:c++17 /EHsc /MT /O2 /W4 "${path.resolve('electron/windows-job-helper.cpp')}" /Fo:"${path.resolve('dist-electron/windows-job-helper.obj')}" /Fe:"${path.resolve('dist-electron/windows-job-helper.exe')}" /link /INCREMENTAL:NO`
  const built = spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], { stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: true })
  if (built.error) throw built.error
  if (built.status !== 0) throw new Error('No se pudo compilar el supervisor de Windows.')
}
