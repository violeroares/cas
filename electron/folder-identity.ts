import { accessSync, constants, opendirSync, realpathSync, statSync, type BigIntStats } from 'node:fs'
import path from 'node:path'

export const folderIdentity = (value: BigIntStats) => [value.dev, value.ino, value.birthtimeNs].join(':')

/** Synchronous form of the E3.2 identity check, for transactional startup migrations. */
export function identifyFolderForMigration(candidate: string) {
  if (!path.isAbsolute(candidate)) throw new Error('Invalid folder')
  const canonical = path.normalize(realpathSync(candidate))
  const before = statSync(canonical, { bigint: true })
  if (!before.isDirectory() || before.ino === 0n) throw new Error('Folder identity unavailable')
  accessSync(canonical, constants.R_OK)
  const directory = opendirSync(canonical)
  directory.closeSync()
  const after = statSync(canonical, { bigint: true })
  if (!after.isDirectory() || folderIdentity(before) !== folderIdentity(after) || path.normalize(realpathSync(candidate)) !== canonical) throw new Error('Folder changed')
  return { path: canonical, identity: folderIdentity(after) }
}
