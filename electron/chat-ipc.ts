import { modelIdentity, record } from '../src/persistence-contract'
import type { ChatRequest } from '../src/chat-contract'

export function validChatRequest(value: unknown): value is ChatRequest {
  const request = record(value)
  if (typeof request.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(request.id)) return false
  if (request.action === 'read' || request.action === 'stop') return true
  const entry = (id: unknown) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)
  if (request.action === 'select') return entry(request.response) && entry(request.target)
  if (!modelIdentity(request.model) || typeof request.effort !== 'string' || request.effort.length > 100) return false
  if (request.action === 'retry') return entry(request.response)
  return request.action === 'send' && typeof request.text === 'string' && request.text.length <= 100_000 && !!request.text.trim()
}
