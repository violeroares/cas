export type Mode = 'chat' | 'code'
export type Kind = 'chat' | 'code' | 'duet'
export type Block =
  | { t: 'text'; text: string }
  | { t: 'thinking'; text: string; done: boolean }
  | { t: 'tool'; name: string; arg: string; out?: string; status: 'run' | 'done' }
  | { t: 'todos'; items: { text: string; done: boolean }[] }
  | { t: 'artifact'; id: string; title: string }
  | { t: 'diff'; file: string; add: number; del: number }
  | { t: 'perm'; tool: string; arg: string; state?: 'allowed' | 'denied' }
export interface Msg { id: string; role: 'user' | 'assistant'; blocks: Block[]; liked?: boolean; images?: string[] }
export interface Conv {
  id: string; kind: Kind; title: string; msgs: Msg[]; updated: number; pinned?: boolean; archived?: boolean
  projectId?: string; env?: string; where?: string; branch?: string; worktree?: boolean; worktreeChoice?: boolean; worktreeBase?: string; folder?: string; folderId?: string; folderIds?: string[]; workspaceId?: string
  runtime?: 'pi' | 'prototype'
  titleSource?: import('./chat-contract').ChatTitleSource
  model?: string; effort?: string; perm?: string; warn?: boolean; status?: 'merged' | 'failed'
}
export type Theme = 'light' | 'dark' | 'system'
export type View =
  | { n: 'home' } | { n: 'duet' } | { n: 'conv'; id: string } | { n: 'projects' } | { n: 'project'; id: string }
  | { n: 'library' } | { n: 'plugins' } | { n: 'explore' } | { n: 'scheduled' }
export type PanelTab = 'changes' | 'browser' | 'files' | 'terminal' | 'sidechat' | 'tasks' | 'doc' | 'sheet' | 'slides' | 'data' | 'design' | 'board'
export interface MenuItem {
  label?: string; icon?: string; onClick?: () => void; sep?: boolean; header?: string; hint?: string; sub?: string; trail?: string
  checked?: boolean; kbd?: string; disabled?: boolean; danger?: boolean; items?: MenuItem[]; chevron?: boolean; ext?: boolean
  toggle?: boolean; onToggle?: (v: boolean) => void; button?: string; search?: boolean; pill?: { text: string; link?: string }; note?: string; keep?: boolean; box?: boolean; tag?: string; info?: boolean; expand?: MenuItem[]; find?: boolean
  /** Botones secundarios que aparecen al pasar el puntero (por ejemplo, configurar y fijar un entorno). */
  actions?: MenuAction[]
  searchItems?: MenuItem[]
  /** Optional submenu width and accessible tooltip, independent of its visible label. */
  submenuWidth?: number; title?: string
  /** Tooltip propio de la fila, junto al menú. */
  tip?: string
}
export interface MenuAction { icon: string; label: string; onClick: () => void; active?: boolean; activeLabel?: string; toggle?: boolean; isActive?: () => boolean }
export interface MenuState { x: number; y: number; w: number; items: MenuItem[]; anchor?: HTMLElement; up?: boolean; compact?: boolean }
export type Modal =
  | { k: 'settings'; s: string } | { k: 'search'; tab: string } | { k: 'newProject' } | { k: 'rename'; id: string; value: string } | { k: 'saveSessionEnv'; id: string }
  | { k: 'delete'; id: string; what: 'conv' | 'project' } | { k: 'closeSession'; id: string; how: 'archive' | 'delete' } | { k: 'shortcuts' } | { k: 'share'; id: string } | { k: 'projectEdit'; id: string; s?: string }
  | { k: 'connect'; name: string } | { k: 'ssh' } | { k: 'newEnv'; onCreate?: (id: string) => void }
  | { k: 'editEnv'; workspaceId: string } | { k: 'upgrade' } | { k: 'feedback' } | { k: 'whatsnew' } | { k: 'newSchedule' }

export interface PChat { id: string; role: 'user' | 'assistant'; text: string; suggest?: { items: string[]; started?: boolean }; after?: string; ref?: string; date?: number }
export interface PThread { id: string; title: string; sub: string; status: 'running' | 'idle' | 'resolved'; at: number; thumbs: number; age: string }
export interface PFile { id: string; name: string; sub: string; kind: 'folder' | 'file' | 'artifact'; age: string }
export interface Project {
  id: string; name: string; desc: string; instructions: string; goal: string; icon: string; color: string; pinned?: boolean; updated: number; archived?: boolean
  models: { coord: string; coordEffort?: string; threads: string; effort: string }; autoContinue: boolean; notif: { done: boolean; attention: boolean }; autoMemory: boolean
  env: { cloud: string; repos: string[]; local: boolean; folders: string[]; defaultFolder: number }
  chat: PChat[]; threads: PThread[]; artifacts: { id: string; title: string; age: string; isNew?: boolean }[]; files: PFile[]
}
