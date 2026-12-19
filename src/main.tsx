import { createRoot } from 'react-dom/client'
import App from './App'
import { flushModelSettings, initEnabledModels } from './catalog'
import { flushStore, getState, initStore } from './store'
import './styles.css'

const root = createRoot(document.getElementById('root')!)
void initStore().then(enabled => {
  initEnabledModels(enabled)
  // Before the first frame of the interface, so it does not paint in the other theme.
  const { theme } = getState()
  document.documentElement.dataset.theme = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light'
  const desktop = (window as Window & { desktop?: { onPersistenceFlush: (flush: () => Promise<void>) => void } }).desktop
  desktop?.onPersistenceFlush(async () => { await Promise.all([flushStore(), flushModelSettings()]) })
  root.render(<App />)
}).catch(() => {
  root.render(<p role="alert">No se pudo cargar la configuración de CAS. Cerrá la aplicación y volvé a abrirla.</p>)
})
