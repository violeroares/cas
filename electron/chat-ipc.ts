import { modelIdentity, record } from '../src/persistence-contract'
import { MAX_APPROVAL_NOTE_CHARS, MAX_CHAT_FILES, MAX_CHAT_IMAGE_BYTES, MAX_CHAT_MESSAGE_CHARS, MAX_CHAT_UPLOAD_BYTES, type AgentKind, type ChatRequest } from '../src/chat-contract'

export function validChatRequest(value: unknown, kind: AgentKind = 'chat'): value is ChatRequest {
  const request = record(value)
  if (typeof request.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(request.id)) return false
  if (request.action === 'approve') return Object.keys(request).every(key => ['action', 'id', 'token', 'accept', ...(kind === 'code' ? ['mode', 'note', 'save'] : [])].includes(key)) && typeof request.token === 'string' && /^[0-9a-f-]{36}$/.test(request.token) && typeof request.accept === 'boolean' &&
    (request.mode === undefined || request.accept === true && (request.mode === 'Aceptar ediciones' || request.mode === 'Automático')) &&
    (request.save === undefined || request.save === true && request.accept === true && request.mode === undefined) &&
    (request.note === undefined || request.accept === false && typeof request.note === 'string' && !!request.note.trim() && request.note.length <= MAX_APPROVAL_NOTE_CHARS)
  const only = (keys: string[]) => Object.keys(request).every(key => keys.includes(key))
  if (request.action === 'rename') return only(['action', 'id', 'title']) && typeof request.title === 'string' && !!request.title.trim() && request.title.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(request.title)
  if (request.action === 'read' || request.action === 'stop') return only(['action', 'id'])
  if (request.action === 'mode') return kind === 'code' && only(['action', 'id', 'mode']) && ['Manual', 'Aceptar ediciones', 'Plan', 'Automático'].includes(request.mode as string)
  const entry = (id: unknown) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)
  if (request.action === 'select') return only(['action', 'id', 'response', 'target']) && entry(request.response) && entry(request.target)
  if (request.action === 'result') return only(['action', 'id', 'entry', 'callId']) && entry(request.entry) &&
    typeof request.callId === 'string' && !!request.callId && request.callId.length <= 2000
  if (request.scope !== undefined) {
    const scope = record(request.scope)
    if (!Object.keys(scope).every(key => ['folderIds', 'mode', ...(kind === 'code' ? ['workspaceId', 'worktree'] : [])].includes(key)) || !Array.isArray(scope.folderIds) || scope.folderIds.length > 1000 ||
      new Set(scope.folderIds).size !== scope.folderIds.length || !scope.folderIds.every(id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) ||
      (scope.workspaceId !== undefined && (kind !== 'code' || scope.folderIds.length !== 0 || typeof scope.workspaceId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(scope.workspaceId))) ||
      !['Manual', 'Automático', ...(kind === 'code' ? ['Aceptar ediciones', 'Plan'] : [])].includes(String(scope.mode))) return false
    if (scope.worktree !== undefined) {
      const worktree = record(scope.worktree)
      if (request.action !== 'send' || !scope.folderIds.length && scope.workspaceId === undefined || typeof scope.worktree !== 'object' || Array.isArray(scope.worktree) || Object.keys(worktree).length !== 1 ||
        typeof worktree.baseRef !== 'string' || !/^[A-Za-z0-9._/-]{1,200}$/.test(worktree.baseRef) || worktree.baseRef.startsWith('-') || worktree.baseRef.startsWith('/') || worktree.baseRef.endsWith('/')) return false
    }
  }
  if (!modelIdentity(request.model) || typeof request.effort !== 'string' || request.effort.length > 100) return false
  if (request.action === 'retry') return only(['action', 'id', ...(request.user === undefined ? ['response'] : ['user']), 'model', 'effort', 'scope']) && entry(request.user === undefined ? request.response : request.user)
  if (request.action !== 'send' || !only(['action', 'id', 'text', 'model', 'effort', 'uploads', 'scope']) || typeof request.text !== 'string' || request.text.length > MAX_CHAT_MESSAGE_CHARS) return false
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
