import { modelIdentity, record } from '../src/persistence-contract'
import { MAX_CHAT_FILES, MAX_CHAT_IMAGE_BYTES, MAX_CHAT_MESSAGE_CHARS, MAX_CHAT_UPLOAD_BYTES, type ChatRequest } from '../src/chat-contract'

export function validChatRequest(value: unknown): value is ChatRequest {
  const request = record(value)
  if (typeof request.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(request.id)) return false
  if (request.action === 'read' || request.action === 'stop') return true
  const entry = (id: unknown) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)
  if (request.action === 'select') return entry(request.response) && entry(request.target)
  if (!modelIdentity(request.model) || typeof request.effort !== 'string' || request.effort.length > 100) return false
  if (request.action === 'retry') return entry(request.response)
  if (request.action !== 'send' || typeof request.text !== 'string' || request.text.length > MAX_CHAT_MESSAGE_CHARS) return false
  if (request.uploads === undefined) return !!request.text.trim()
  if (!Array.isArray(request.uploads) || request.uploads.length > MAX_CHAT_FILES) return false
  let size = 0
  for (const upload of request.uploads) {
    const { name, mimeType, bytes } = record(upload)
    if (typeof name !== 'string' || !name.length || name.length > 200 || /[\\/\u0000-\u001f\u007f]/.test(name)) return false
    if (typeof mimeType !== 'string' || mimeType.length > 100 || !(bytes instanceof Uint8Array) ||
        !bytes.byteLength || bytes.byteLength > MAX_CHAT_IMAGE_BYTES) return false
    size += bytes.byteLength
  }
  return size <= MAX_CHAT_UPLOAD_BYTES && (!!request.text.trim() || request.uploads.length > 0)
}
