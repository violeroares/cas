import { execFile } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

/** Stable identity of CAS in Windows, shared by `npm start` and the future installer. */
export const APP_ID = 'com.chris.agentstudio'
export const APP_NAME = 'Chris Agent Studio'

const reg = (args: string[]) => new Promise<void>((resolve, reject) => {
  execFile(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), args, { windowsHide: true, timeout: 5000 }, error => error ? reject(error) : resolve())
})

/**
 * Name and logo Windows shows at the top of every notification of this AppUserModelID. The registry entry wins over the
 * Start menu shortcut that Electron names after its executable («Electron» with `npm start`).
 * The logo is copied to the profile because Windows cannot read inside a packaged app.asar.
 */
export async function registerWindowsIdentity(logo: string, profile: string, run: (args: string[]) => Promise<void> = reg) {
  const copy = path.join(profile, 'notification-logo.png')
  await mkdir(profile, { recursive: true })
  await copyFile(logo, copy)
  const key = 'HKCU\\Software\\Classes\\AppUserModelId\\' + APP_ID
  for (const [name, value] of [['DisplayName', APP_NAME], ['IconUri', copy]] as const) await run(['add', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'])
}

/**
 * Taskbar identity of the `npm start` window. Windows takes the taskbar icon from the Start menu shortcut that shares the
 * window's AppUserModelID, and Electron's own one (`Electron.lnk`) has the icon of electron.exe. With an id that has no
 * shortcut the taskbar draws the window's own icon at its exact size; notifications keep APP_ID. An installed CAS needs
 * none of this: its executable and shortcut carry the icon and APP_ID.
 */
export const DEVELOPMENT_WINDOW_ID = APP_ID + '.dev'
