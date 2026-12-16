import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Markdown } from '../components/markdown/Markdown'
import '../styles.css'
import './renderer-demo.css'
import texto from './respuestas/01-texto.md?raw'
import codigo from './respuestas/02-codigo.md?raw'
import arbol from './respuestas/03-arbol.md?raw'
import tablas from './respuestas/04-tablas.md?raw'
import formulas from './respuestas/05-formulas.md?raw'
import citas from './respuestas/06-citas.md?raw'
import seguridad from './respuestas/07-seguridad.md?raw'
import streamingText from './respuestas/08-streaming.md?raw'

// Conversación de demostración del renderizador. Es una página aparte: no se carga en la app ni se guarda como dato.
const CONVERSATION: [string, string][] = [
  ['Armame un plan para validar cómo se muestran las respuestas.', texto],
  ['Mostrame ejemplos de código en varios lenguajes.', codigo],
  ['¿Cómo quedaría la estructura de carpetas?', arbol],
  ['Compará los modelos en una tabla.', tablas],
  ['Escribí algunas fórmulas.', formulas],
  ['Agregá una cita y un separador.', citas],
  ['¿Qué pasa si la respuesta trae HTML o código malicioso?', seguridad],
]
type Theme = 'light' | 'dark'

function Demo() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('md-demo-theme') as Theme) || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
  const [wide, setWide] = useState(false)
  const [streamed, setStreamed] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const timer = useRef<number>()
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('md-demo-theme', theme) }, [theme])
  useEffect(() => () => window.clearInterval(timer.current), [])
  useEffect(() => { const el = scroll.current; if (running && el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight }, [streamed, running])

  // Simula un streaming con trozos de 1 a 6 caracteres, para que el Markdown quede incompleto en cualquier punto.
  const play = () => {
    window.clearInterval(timer.current)
    let i = 0; setStreamed(''); setRunning(true)
    requestAnimationFrame(() => scroll.current && (scroll.current.scrollTop = scroll.current.scrollHeight))
    timer.current = window.setInterval(() => {
      i = Math.min(streamingText.length, i + 1 + Math.floor(Math.random() * 6))
      setStreamed(streamingText.slice(0, i))
      if (i >= streamingText.length) { window.clearInterval(timer.current); setRunning(false) }
    }, 24)
  }

  return <div className="md-demo">
    <header className="md-demo-bar">
      <b>Renderizador de respuestas</b><span className="md-demo-sub">Conversación de demostración</span>
      <span className="md-demo-sp" />
      <div className="md-demo-seg" role="group" aria-label="Tema">
        <button className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}>Claro</button>
        <button className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}>Oscuro</button>
      </div>
      <div className="md-demo-seg" role="group" aria-label="Ancho">
        <button className={!wide ? 'on' : ''} onClick={() => setWide(false)}>Estrecho</button>
        <button className={wide ? 'on' : ''} onClick={() => setWide(true)}>Ancho</button>
      </div>
      <button className="btn dark" onClick={play} disabled={running}>{running ? 'Recibiendo…' : 'Simular streaming'}</button>
    </header>
    <div className={'scroll' + (wide ? ' conv-wide' : '')} ref={scroll}><div className="convo">
      {CONVERSATION.map(([q, a], i) => <Turn key={i} q={q} a={a} />)}
      {streamed !== null && <Turn q="Respondé en streaming para probar el renderizado progresivo." a={streamed} streaming={running} />}
    </div></div>
  </div>
}

const Turn = ({ q, a, streaming }: { q: string; a: string; streaming?: boolean }) => <>
  <div className="um">{q}</div>
  <div className="am">{a ? <Markdown text={a} streaming={streaming} /> : <span className="spinner" />}</div>
</>

createRoot(document.getElementById('root')!).render(<Demo />)
