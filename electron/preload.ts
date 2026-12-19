import { contextBridge, ipcRenderer } from 'electron'
import type { AttachmentCopy, ChatBridge, ChatDelta } from '../src/chat-contract'
import type { PersistenceBridge } from '../src/persistence-contract'
import type { ProfileAvatarBridge } from '../src/profile-contract'
import type { CatalogBridge, CatalogReply } from '../src/catalog-contract'
import type { GitBridge } from '../src/git-contract'
import type { WorktreeBridge } from '../src/worktree-contract'
import type { EnvironmentBridge, FolderTrustChallenge, FolderTrustDecision } from '../src/environment-contract'

const persist: PersistenceBridge = request => ipcRenderer.invoke('persistence:request', request)
const catalog: CatalogBridge = request => ipcRenderer.invoke('catalog:request', request)
contextBridge.exposeInMainWorld('desktop', {
  setTheme: (t: string) => ipcRenderer.invoke('theme:set', t) as Promise<boolean>,
  pickFolder: () => ipcRenderer.invoke('dialog:folder') as Promise<string | null>,
  saveAttachment: (copy: AttachmentCopy) => ipcRenderer.invoke('attachment:save', copy) as Promise<'saved' | 'cancelled' | 'error'>,
  notify: (t: string, b: string) => ipcRenderer.invoke('notify', t, b),
  setZoom: (f: number) => ipcRenderer.invoke('win:zoom', f),
  catalog,
  persist,
  profileAvatar: ((request) => ipcRenderer.invoke('profile:avatar', request)) satisfies ProfileAvatarBridge,
  environment: ((request) => ipcRenderer.invoke('environment:request', request)) satisfies EnvironmentBridge,
  onFolderTrust: (listener: (challenge: FolderTrustChallenge) => void) => {
    const receive = (_event: unknown, challenge: FolderTrustChallenge) => listener(challenge)
    ipcRenderer.on('environment:trust-challenge', receive)
    return () => ipcRenderer.removeListener('environment:trust-challenge', receive)
  },
  decideFolderTrust: (decision: FolderTrustDecision) => ipcRenderer.invoke('environment:trust-decision', decision) as Promise<boolean>,
  onFolderTrustCancelled: (listener: () => void) => {
    ipcRenderer.on('environment:trust-cancelled', listener)
    return () => ipcRenderer.removeListener('environment:trust-cancelled', listener)
  },
  onFolderTrustChanged: (listener: () => void) => {
    const receive = () => listener()
    ipcRenderer.on('environment:trust-changed', receive)
    return () => ipcRenderer.removeListener('environment:trust-changed', receive)
  },
  git: ((request) => ipcRenderer.invoke('git:request', request)) satisfies GitBridge,
  worktree: ((request) => ipcRenderer.invoke('worktree:request', request)) satisfies WorktreeBridge,
  onGitChanged: (listener: () => void) => {
    const receive = () => listener()
    ipcRenderer.on('git:changed', receive)
    return () => ipcRenderer.removeListener('git:changed', receive)
  },
  chat: ((request) => ipcRenderer.invoke('chat:request', request)) satisfies ChatBridge,
  code: ((request) => ipcRenderer.invoke('code:request', request)) satisfies ChatBridge,
  onChatDelta: (listener: (delta: ChatDelta) => void) => {
    const receive = (_event: unknown, delta: ChatDelta) => listener(delta)
    ipcRenderer.on('chat:delta', receive)
    return () => ipcRenderer.removeListener('chat:delta', receive)
  },
  onOpenConversation: (listener: (id: string, kind: 'chat' | 'code') => void) => {
    ipcRenderer.on('app:open-conversation', (_event, id: string, kind: 'chat' | 'code') => listener(id, kind))
  },
  onPersistenceFlush: (flush: () => Promise<void>) => {
    ipcRenderer.on('persistence:flush', (_event, token: number) => {
      void flush().then(
        () => ipcRenderer.send('persistence:flushed', token, true),
        () => ipcRenderer.send('persistence:flushed', token, false),
      )
    })
    ipcRenderer.send('persistence:ready')
  },
  onCatalog: (listener: (reply: CatalogReply) => void) => {
    const receive = (_event: unknown, reply: CatalogReply) => listener(reply)
    ipcRenderer.on('catalog:update', receive)
    return () => ipcRenderer.removeListener('catalog:update', receive)
  },
})
