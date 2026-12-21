import { useEffect, useState } from 'react'
import { Activity } from './components/Activity'
import { Panel } from './components/Panel'
import { Sidebar, Titlebar } from './components/Shell'
import { ModalHost } from './components/Modals'
import { MenuHost, Toasts } from './components/ui'
import { AttachmentPreviewHost } from './components/Attachments'
import { FolderTrustHost } from './components/FolderTrust'
import { back, closeMenu, createConv, forward, getState, go, isNarrow, openModal, set, toggleSidebar, togglePanel, useS } from './store'
import { ProjectView } from './views/Project'
import { ChatHome, CodeHome, ConvView, DuetHome, Explore, Library, Plugins, Projects, Scheduled } from './views/Views'

export default function App() {
  const theme = useS(s => s.theme); const view = useS(s => s.view); const mode = useS(s => s.mode); const zoom = useS(s => s.prefs.zoom)
  const [sysDark, setSysDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = theme === 'dark' || (theme === 'system' && sysDark)
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])
  useEffect(() => { (window as any).desktop?.setTheme(theme) }, [theme])
  // E5.1.4: «Ajustar bloques de código al ancho».
  const wrap = useS(s => !!s.prefs.timeline?.wrap)
  useEffect(() => { document.body.classList.toggle('tl-wrap', wrap) }, [wrap])
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'); const f = () => setSysDark(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  useEffect(() => { const f = () => set({ w: innerWidth, drawerOpen: innerWidth >= 768 ? false : getState().drawerOpen, panelFull: innerWidth >= 768 ? false : getState().panelFull }); addEventListener('resize', f); f(); return () => removeEventListener('resize', f) }, [])
  useEffect(() => { (window as any).desktop?.setZoom(parseInt(zoom) / 100) }, [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const c = e.ctrlKey || e.metaKey; const key = e.key.toLowerCase()
      if (c && key === 'k') { e.preventDefault(); openModal({ k: 'search', tab: 'Todo' }) } else if (c && !e.shiftKey && key === 'b') { e.preventDefault(); toggleSidebar() }
      else if (c && key === '.') { e.preventDefault(); togglePanel() } else if (c && key === ',') { e.preventDefault(); openModal({ k: 'settings', s: 'Perfil' }) }
      else if (c && key === 'n') { e.preventDefault(); go({ n: 'home' }) } else if (c && key === '/') { e.preventDefault(); openModal({ k: 'shortcuts' }) }
      else if (c && e.shiftKey && key === 'd') { e.preventDefault(); togglePanel('changes') } else if (c && e.shiftKey && key === 'b') { e.preventDefault(); togglePanel('browser') }
      else if (c && e.shiftKey && key === 'f') { e.preventDefault(); togglePanel('files') } else if (c && (key === '|' || key === '\\')) { e.preventDefault(); togglePanel('terminal') }
      else if (c && key === 'ñ') { e.preventDefault(); togglePanel('sidechat') } else if (e.altKey && e.key === 'ArrowLeft') back(); else if (e.altKey && e.key === 'ArrowRight') forward()
      else if (e.key === 'Escape') { if (getState().drawerOpen) set({ drawerOpen: false }) }
    }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [])
  const body = view.n === 'home' ? (mode === 'code' ? <CodeHome /> : <ChatHome />) : view.n === 'duet' ? <DuetHome /> : view.n === 'conv' ? <ConvView id={view.id} key={view.id} /> :
    view.n === 'projects' ? <Projects /> : view.n === 'project' ? <ProjectView id={view.id} key={view.id} /> : view.n === 'library' ? <Library /> : view.n === 'plugins' ? <Plugins /> : view.n === 'explore' ? <Explore /> : <Scheduled />
  return <div className="app" onContextMenu={e => { if (!(e.target as HTMLElement).closest('.item')) e.preventDefault() }}>
    <Titlebar /><Sidebar />
    <div className="maincol"><main className="main">{body}</main>{view.n === 'conv' && mode === 'code' && <Activity cid={view.id} />}<Panel /></div>
    <MenuHost /><ModalHost /><AttachmentPreviewHost /><Toasts /><FolderTrustHost />
  </div>
}
