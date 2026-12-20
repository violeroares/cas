import path from 'node:path'
import type { createEditTool, createFindTool, createLsTool, createReadTool, createWriteTool } from '@earendil-works/pi-coding-agent'
import type { Availability } from '../src/environment-contract'
import type { WorkspaceFolderScope } from './workspaces'
import { SecurityRejection } from './security-rejection'

/** No production OS backend has been verified for handle-relative containment yet. */
export const restrictedFileAvailability: Availability = Object.freeze({ status: 'unavailable', reason: 'not-verified' })

/** Lexical filter only. Passing it does not demonstrate filesystem containment. */
export function scopedPathComponents(root: string, input: string): string[] {
  if (!input || input.length > 32767 || /[\x00-\x1f]/.test(input) || !path.isAbsolute(root)) throw new SecurityRejection('Ruta de archivo inválida.')
  const windows = process.platform === 'win32'
  const normalizedRoot = windows ? root.replace(/\//g, '\\') : root
  const candidate = windows ? input.replace(/\//g, '\\') : input
  if (windows && (!/^[A-Za-z]:\\/.test(normalizedRoot) || candidate.startsWith('\\\\')) || !windows && candidate.includes('\\')) throw new SecurityRejection('Ruta de dispositivo o red no admitida.')
  let relative = candidate
  if (path.isAbsolute(candidate)) {
    const prefix = normalizedRoot.endsWith(path.sep) ? normalizedRoot : normalizedRoot + path.sep
    if (candidate === normalizedRoot) return []
    // Exact prefix rather than a case-folded comparison: Windows also supports case-sensitive directories.
    if (!candidate.startsWith(prefix)) throw new SecurityRejection('Ruta fuera de la carpeta autorizada.')
    relative = candidate.slice(prefix.length)
  }
  if (relative === '.' || relative === '') return []
  const components = relative.split(path.sep)
  for (const part of components) {
    const device = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])$/i.test(part.split('.')[0].trimEnd())
    if (part === '..' || !part || /^[~@]/.test(part) || windows && (/[<>:"|?*]/.test(part) || /[. ]$/.test(part) && part !== '.' || device)) throw new SecurityRejection('Ruta de archivo no admitida.')
  }
  return components.filter(part => part !== '.')
}

type ReadOperations = NonNullable<NonNullable<Parameters<typeof createReadTool>[1]>['operations']>
type EditOperations = NonNullable<NonNullable<Parameters<typeof createEditTool>[1]>['operations']>
type WriteOperations = NonNullable<NonNullable<Parameters<typeof createWriteTool>[1]>['operations']>
type LsOperations = NonNullable<NonNullable<Parameters<typeof createLsTool>[1]>['operations']>
type FindOperations = NonNullable<NonNullable<Parameters<typeof createFindTool>[1]>['operations']>

/** Pi's injected operations, deliberately fail-closed until E3.5 supplies a verified backend.
 * These are not registered as tools; in particular Pi's read resolver performs native probes
 * before the adapter is reached, and grep always invokes local ripgrep.
 */
export function restrictedFileOperations(scope: WorkspaceFolderScope): {
  read: ReadOperations; edit: EditOperations; write: WriteOperations; ls: LsOperations; find: FindOperations
} {
  const deny = async (absolutePath: string): Promise<never> => {
    scopedPathComponents(scope.root.path, absolutePath)
    await scope.verify()
    // No path-based filesystem operation after authorization: the OS containment primitive is missing.
    throw new Error('Acceso a archivos deshabilitado: aislamiento de rutas todavía no verificado.')
  }
  return {
    read: { access: deny, readFile: deny, detectImageMimeType: deny },
    edit: { access: deny, readFile: deny, writeFile: deny },
    write: { mkdir: deny, writeFile: deny },
    ls: { exists: deny, stat: deny, readdir: deny },
    find: { exists: deny, glob: (_pattern, cwd) => deny(cwd) },
  }
}
