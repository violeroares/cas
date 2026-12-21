import type { InferenceSelection } from './environment-contract'
import type { RunRecord, ToolRecord, ToolPreview, SessionStats } from './execution-model'
import type { ContextSnapshot } from './context-usage'

export type AssistantBlock =
  | { index: number; kind: 'text'; text: string }
  /** E4.4.7: the session now runs in another directory. It is not part of any answer. */
  | { index: number; kind: 'notice'; notice: string; text?: never }
  | { index: number; kind: 'reasoning'; text: string; receiving?: boolean; durationMs?: number }
  /** E5.1.3: a tool call, where the model asked for it. `entry` and `tool.id` identify it to ask for its result. A
   *  denied or interrupted one is a `denied` block instead, so each call appears once. No view shows it yet. */
  | { index: number; kind: 'tool'; entry: string; tool: ToolRecord; text?: never }
  /** A file write or edit the user denied from its authorization card. It carries no `text`, so it never counts as part of the answer. */
  | { index: number; kind: 'denied'; tool: 'write' | 'edit' | 'powershell'; path: string; description?: string; /** E4.4.6: set when it was interrupted instead of denied. */ interrupted?: 'not-run' | 'unconfirmed' | 'unknown'
      /** Which call it was, when it was interrupted: what it had printed is read by these. */ entry?: string; callId?: string; text?: never }

export interface ChatMessage {
  id?: string
  alternatives?: string[]
  retryable?: boolean
  role: 'user' | 'assistant'
  text: string
  blocks?: AssistantBlock[]
  attachments?: ChatAttachment[]
}

export type ChatPermissionMode = 'Manual' | 'Automático'
export interface ChatScope { folderIds: string[]; mode: ChatPermissionMode }
export type CodePermissionMode = ChatPermissionMode | 'Aceptar ediciones' | 'Plan'
/** `worktree` is only honoured for the first message of a Code session without a link: Main creates and links the worktree from this base branch. An existing link always wins. */
export interface CodeScope { folderIds: string[]; workspaceId?: string; mode: CodePermissionMode; worktree?: { baseRef: string } }
export type AgentScope = ChatScope | CodeScope
export type AgentKind = 'chat' | 'code'
export const codePermissionMode = (mode: unknown): CodePermissionMode => mode === 'Aceptar ediciones' || mode === 'Plan' || mode === 'Manual' ? mode : 'Automático'
/** One line of the preview of a file change, as Pi's own diff produces it. */
export interface DiffRow { type: 'add' | 'del' | 'ctx' | 'gap'; line?: number; text: string }
export interface FilePreview { path: string; rows: DiffRow[]; truncated?: boolean; /** Not shown: it could not be redacted with certainty. */ omitted?: boolean }
export interface ChatApproval { token: string; tool: string; scope: string;
  /** The call this asks about, so that the transcript does not show it a second time. */
  callId?: string; entry?: string; requestedPath?: string; requestedCommand?: string; preview?: FilePreview
  /** Writes and edits: the new content, to copy it while the authorization is pending. */
  copy?: string
  /** Command cards: what the model says the command is for. */
  description?: string
  /** What "Permitir siempre" would do, decided in Main: switch the session to Aceptar ediciones, or save this exact command for the project. Absent: not offered. */
  always?: 'edits' | 'project'
  /** "Permitir y cambiar a Automático" is offered. */
  automatic?: boolean }
/** The modes a file authorization card can switch the current session to. */
export type ApprovalMode = 'Aceptar ediciones' | 'Automático'
export interface ApprovalDecision { accept: boolean; mode?: ApprovalMode; note?: string; save?: boolean }
export const MAX_APPROVAL_NOTE_CHARS = 10_000
export const chatPermissionMode = (mode: unknown): ChatPermissionMode => mode === 'Manual' ? 'Manual' : 'Automático'

export type ChatTitleSource = 'provisional' | 'generated' | 'manual'
export interface ChatTitle { title: string; titleSource: ChatTitleSource }
export const MAX_CHAT_TITLE_CHARS = 120
export const PROVISIONAL_TITLE_CHARS = 45
/**
 * The title a conversation has until Pi writes the real one (or for good if that never happens, as in a response that was stopped): the start of the
 * message in one line, with no Markdown or list marks, cut between words at about 45 characters. It asks nothing of any model.
 */
export function provisionalChatTitle(text: string): string {
  const line = text.replace(/```[^\n]*/g, '\n').split(/\r?\n/).map(part => part.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()).find(part => /[\p{L}\p{N}]/u.test(part)) ?? ''
  const plain = line
    .replace(/^(?:[#>]+|[-*+•]|\d+[.)])\s+/u, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ').trim().replace(/[\s.:;,\-–—]+$/u, '')
  if (!plain) return 'Chat con adjuntos'
  if (plain.length <= PROVISIONAL_TITLE_CHARS) return plain
  const cut = plain.slice(0, PROVISIONAL_TITLE_CHARS + 1)
  const end = cut.lastIndexOf(' ')
  // A first word longer than the limit stays whole: a word is never cut.
  return (end > 0 ? cut.slice(0, end) : plain.split(' ')[0]).replace(/[\s.:;,\-–—]+$/u, '')
}

export type ChatRequest =
  | { action: 'read'; id: string }
  /** E5.1.3: the result of one call of the branch on screen. */
  | { action: 'result'; id: string; entry: string; callId: string }
  | { action: 'rename'; id: string; title: string }
  | { action: 'stop'; id: string }
  /** `mode` or `save` (only with accept) and `note` (only without) belong to the authorization cards of Code. */
  | { action: 'approve'; id: string; token: string; accept: boolean; mode?: ApprovalMode; note?: string; save?: boolean }
  /** The user changed the permission mode of a running Code session: the pending authorization is decided again. It never accepts by itself. */
  | { action: 'mode'; id: string; mode: CodePermissionMode }
  | { action: 'select'; id: string; response: string; target: string }
  /** Exactly one of `response` (an answer with text, which gets another alternative) and `user` (a message whose turn failed or was stopped without text). */
  | ({ action: 'retry'; id: string; response?: string; user?: string; scope?: AgentScope } & InferenceSelection)
  | ({ action: 'send'; id: string; text: string; uploads?: ChatUpload[]; scope?: AgentScope } & InferenceSelection)

export interface ToolResult { text: string; isError: boolean; truncated: boolean; images: number
  /** What a write or an edit did, from the arguments and result Pi keeps of that call. */ preview?: FilePreview & FileCopy }
/** What the copy button takes: the new content of one operation, and whether it had to be cut. */
export interface FileCopy { copy?: string; copyCut?: boolean }
export interface ChatReply {
  result?: ToolResult
  /** Only for `send`: whether Pi kept the message of the user. Absent when it could not be determined, which the renderer settles against the saved history. */
  persisted?: boolean
  messages?: ChatMessage[]
  title?: ChatTitle
  error?: string
  cancelled?: boolean
  /** E5.1.1: the runs of the answers on screen, with their turns and tool calls. */
  runs?: RunRecord[]
  /** E5.1.8A: Code only. The occupancy of the context of the branch on screen. */
  context?: ContextSnapshot
  /** E5.1.4: Code only. What the whole session consumed and took. */
  stats?: SessionStats
}
export type ActiveExecutionPhase = 'preparing' | 'initializing' | 'connecting' | 'waiting' | 'authorization' | 'reasoning' | 'responding' | 'tools'
export type ExecutionOutcome = 'completed' | 'cancelled' | 'error'
/** `id` is the session. `run` identifies the execution an event belongs to; only titles, which are not part of one, lack it. */
export type ChatDelta = { id: string; run?: string } & (
  | { kind: 'run'; session: string; startedAt: number }
  | { kind: 'turn'; turn: number }
  | { kind: 'context'; context: ContextSnapshot }
  | { kind: 'tool'; turn: number; tool: ToolRecord }
  | { kind: 'tool-preview'; tool: ToolPreview }
  /** E5.1.3: what a running command has printed so far (the end of it). */
  | { kind: 'tool-output'; turn: number; callId: string; text: string; truncated: boolean }
  /** E5.1.4: the call passed every check and authorization, and Pi is about to run it. */
  | { kind: 'tool-started'; turn: number; callId: string }
  | { kind: 'phase'; phase: ActiveExecutionPhase }
  | ({ kind: 'title' } & ChatTitle)
  | { kind: 'assistant' }
  /** The note sent with a denial, as the agent receives it. */
  | { kind: 'user'; text: string }
  | { kind: 'approval'; approval: ChatApproval | null }
  | { kind: 'text' | 'reasoning'; index: number; text: string }
  | { kind: 'reasoning-paused'; index: number; durationMs: number }
  | { kind: 'block-end'; block: AssistantBlock }
)
export type ChatBridge = (request: ChatRequest) => Promise<ChatReply>
export const MAX_CHAT_FILES = 4
export const MAX_CHAT_MESSAGE_CHARS = 100_000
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
export interface ChatAttachment { name: string; image?: { mimeType: ChatImageType; data: string }; text?: string }

// Pegar un texto extenso en el Composer de Chat lo convierte en el adjunto «Texto pegado.txt», como Claude Desktop.
// Umbral: 4000 caracteres o 60 líneas, lo que ocurra primero. Por debajo, el texto se pega normalmente en el mensaje.
// El adjunto usa el mismo sistema que los archivos elegidos, con sus límites (por ejemplo, 64 KiB por archivo de texto).
export const LONG_PASTE_MIN_CHARS = 4000
export const LONG_PASTE_MIN_LINES = 60
export const PASTED_TEXT_NAME = 'Texto pegado.txt'
export const isLongPaste = (text: string) =>
  text.length >= LONG_PASTE_MIN_CHARS || (text.length > 0 && text.split(/\r\n|\r|\n/).length >= LONG_PASTE_MIN_LINES)
/** Caracteres de control que el proceso principal rechaza en un archivo de texto adjunto. */
export const binaryTextPattern = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

/** Guardado de una copia de un adjunto: el usuario elige el destino en el diálogo nativo de Electron. */
export interface AttachmentCopy { name: string; bytes: Uint8Array }
export const MAX_ATTACHMENT_COPY_BYTES = MAX_CHAT_UPLOAD_BYTES
