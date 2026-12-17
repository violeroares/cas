import { nativeImage } from 'electron'
import { open } from 'node:fs/promises'
import type { Repositories } from './repositories'
import type { ProfileAvatarReply } from '../src/profile-contract'

const maxBytes = 10 * 1024 * 1024
const maxSide = 8192
const minSide = 32
const size = 256
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Header inspection, adapted from CAS 0.0.10, before native decoding. */
export function avatarDimensions(bytes: Buffer): { width: number; height: number } | undefined {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(pngSignature) && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(8) === 13) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return
  let at = 2
  while (at + 4 <= bytes.length && bytes[at++] === 0xff) {
    while (bytes[at] === 0xff) at++
    const marker = bytes[at++]
    if (marker === 0xda || marker === 0xd9 || at + 2 > bytes.length) return
    const length = bytes.readUInt16BE(at)
    if (length < 2 || at + length > bytes.length) return
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8) {
      return { width: bytes.readUInt16BE(at + 5), height: bytes.readUInt16BE(at + 3) }
    }
    at += length
  }
}

export async function avatarThumbnail(filename: string): Promise<string> {
  const file = await open(filename, 'r')
  let bytes: Buffer
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) throw new Error('Invalid picture size')
    const buffer = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== stat.size) throw new Error('Picture changed')
    bytes = buffer.subarray(0, offset)
  } finally { await file.close() }
  const dimensions = avatarDimensions(bytes)
  if (!dimensions || Math.min(dimensions.width, dimensions.height) < minSide || Math.max(dimensions.width, dimensions.height) > maxSide) throw new Error('Invalid picture dimensions')
  const image = nativeImage.createFromBuffer(bytes)
  const { width, height } = image.getSize()
  if (image.isEmpty() || Math.min(width, height) < minSide || Math.max(width, height) > maxSide) throw new Error('Invalid picture')
  const side = Math.min(width, height)
  const thumbnail = image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side })
    .resize({ width: size, height: size, quality: 'best' }).toPNG()
  if (!thumbnail.length || thumbnail.length > 1024 * 1024) throw new Error('Invalid thumbnail')
  return `data:image/png;base64,${thumbnail.toString('base64')}`
}

export async function profileAvatarRequest(repo: Repositories, input: unknown, pick: () => Promise<string | null>, active: () => boolean): Promise<ProfileAvatarReply> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 || !Object.hasOwn(input, 'action')) return { error: 'Solicitud de foto inválida.' }
  const action = (input as { action: unknown }).action
  if (action !== 'pick' && action !== 'remove') return { error: 'Solicitud de foto inválida.' }
  try {
    if (!active()) return { cancelled: true }
    let avatar: string | null = null
    if (action === 'pick') {
      const filename = await pick()
      if (!filename || !active()) return { cancelled: true }
      avatar = await avatarThumbnail(filename)
    }
    if (!active()) return { cancelled: true }
    repo.setProfileAvatar(avatar)
    return { avatar }
  } catch {
    return { error: action === 'pick' ? 'No se pudo guardar la foto. Elegí una imagen PNG o JPEG válida de hasta 10 MB.' : 'No se pudo quitar la foto de perfil.' }
  }
}
