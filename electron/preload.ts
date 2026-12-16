import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('desktop', {
  setTheme: (t: string) => ipcRenderer.invoke('theme:set', t) as Promise<boolean>,
  pickFolder: () => ipcRenderer.invoke('dialog:folder') as Promise<string | null>,
  notify: (t: string, b: string) => ipcRenderer.invoke('notify', t, b),
  setZoom: (f: number) => ipcRenderer.invoke('win:zoom', f),
})
