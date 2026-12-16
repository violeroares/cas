import { contextBridge, ipcRenderer } from 'electron'
import type { PersistenceBridge } from '../src/persistence-contract'
import type { CatalogBridge, CatalogReply } from '../src/catalog-contract'

const persist: PersistenceBridge = request => ipcRenderer.invoke('persistence:request', request)
const catalog: CatalogBridge = request => ipcRenderer.invoke('catalog:request', request)
contextBridge.exposeInMainWorld('desktop', {
  setTheme: (t: string) => ipcRenderer.invoke('theme:set', t) as Promise<boolean>,
  pickFolder: () => ipcRenderer.invoke('dialog:folder') as Promise<string | null>,
  notify: (t: string, b: string) => ipcRenderer.invoke('notify', t, b),
  setZoom: (f: number) => ipcRenderer.invoke('win:zoom', f),
  catalog,
  persist,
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
