export type AssistantBlock =
  | { index: number; kind: 'text'; text: string }
  | { index: number; kind: 'reasoning'; text: string; receiving?: boolean; durationMs?: number }

export interface ChatMessage {
  id?: string
  alternatives?: string[]
  role: 'user' | 'assistant'
  text: string
  blocks?: AssistantBlock[]
}

export type ChatRequest =
  | { action: 'read'; id: string }
  | { action: 'stop'; id: string }
  | { action: 'select'; id: string; response: string; target: string }
  | { action: 'retry'; id: string; response: string; model: string; effort: string }
  | { action: 'send'; id: string; model: string; effort: string; text: string }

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
