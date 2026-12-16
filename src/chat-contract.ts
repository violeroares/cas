export type AssistantBlock =
  | { index: number; kind: 'text'; text: string }
  | { index: number; kind: 'reasoning'; text: string; receiving?: boolean; durationMs?: number }

export interface ChatMessage {
  id?: string
  alternatives?: string[]
  role: 'user' | 'assistant'
  text: string
  blocks?: AssistantBlock[]
  attachments?: ChatAttachment[]
}

export type ChatRequest =
  | { action: 'read'; id: string }
  | { action: 'stop'; id: string }
  | { action: 'select'; id: string; response: string; target: string }
  | { action: 'retry'; id: string; response: string; model: string; effort: string }
  | { action: 'send'; id: string; model: string; effort: string; text: string; uploads?: ChatUpload[] }

export interface ChatReply {
  messages?: ChatMessage[]
  error?: string
  cancelled?: boolean
}
export type ActiveExecutionPhase = 'initializing' | 'connecting' | 'waiting' | 'reasoning' | 'responding' | 'tools'
export type ExecutionOutcome = 'completed' | 'cancelled' | 'error'
export type ChatDelta = { id: string } & (
  | { kind: 'phase'; phase: ActiveExecutionPhase }
  | { kind: 'assistant' }
  | { kind: 'text' | 'reasoning'; index: number; text: string }
  | { kind: 'reasoning-paused'; index: number; durationMs: number }
  | { kind: 'block-end'; block: AssistantBlock }
)
export type ChatBridge = (request: ChatRequest) => Promise<ChatReply>
export const MAX_CHAT_FILES = 4
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_CHAT_TEXT_FILE_BYTES = 64 * 1024
export const MAX_CHAT_UPLOAD_BYTES = 12 * 1024 * 1024

export const chatImageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export const chatTextExtension = /\.(txt|md|csv|tsv|json|ya?ml|xml|log)$/i
export const looksLikeChatImage = (name: string, mimeType: string) =>
  chatImageTypes.some(type => type === mimeType) || ((!mimeType || mimeType === 'application/octet-stream') && /\.(png|jpe?g|gif|webp)$/i.test(name))
export const unsupportedChatFile = 'Formato no compatible. Usá imágenes PNG, JPEG, GIF o WebP, o archivos de texto UTF-8.'
export type ChatImageType = typeof chatImageTypes[number]
export interface ChatUpload { name: string; mimeType: string; bytes: Uint8Array }
export interface ChatAttachment { name: string; image?: { mimeType: ChatImageType; data: string } }
