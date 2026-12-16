export interface ChatMessage {
  id?: string
  alternatives?: string[]
  role: 'user' | 'assistant'
  text: string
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
export interface ChatDelta { id: string; text: string }
export type ChatBridge = (request: ChatRequest) => Promise<ChatReply>
