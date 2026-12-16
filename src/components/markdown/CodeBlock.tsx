import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../icons'

// Nombres visibles de los lenguajes más comunes. El resto se muestra tal como lo escribió el modelo.
const PLAIN = 'Texto sin formato'
const LABELS: Record<string, string> = {
  js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', ps: 'powershell', ps1: 'powershell',
  yml: 'yaml', md: 'markdown', rb: 'ruby', rs: 'rust', cs: 'c#', csharp: 'c#', cpp: 'c++', kt: 'kotlin', txt: PLAIN, text: PLAIN, plaintext: PLAIN, tree: PLAIN,
}
export const languageLabel = (lang: string) => lang ? LABELS[lang.toLowerCase()] ?? lang.toLowerCase() : PLAIN

// Botón de copiar solo con ícono. Recibe el texto o una función que lo arma en el momento (por ejemplo, una tabla).
export function CopyButton({ text, label = 'Copiar' }: { text: string | (() => string); label?: string }) {
  const [done, setDone] = useState(false)
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    const value = typeof text === 'function' ? text() : text
    try { await navigator.clipboard.writeText(value) } catch {
      const ta = document.createElement('textarea'); ta.value = value; ta.style.position = 'fixed'; ta.style.opacity = '0'
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove()
    }
    setDone(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setDone(false), 1600)
  }
  return <button type="button" className={'md-icon-btn' + (done ? ' done' : '')} onClick={copy} aria-label={done ? 'Copiado' : label} title={done ? 'Copiado' : label}>
    <Icon n={done ? 'check' : 'copy'} s={18} />
  </button>
}

// Tarjeta común de bloques de código y árboles: el lenguaje arriba a la izquierda, ampliar y copiar a la derecha.
export function CodeFrame({ lang, raw, tree, children }: { lang: string; raw: string; tree?: boolean; children: ReactNode }) {
  const [big, setBig] = useState(false)
  useEffect(() => {
    if (!big) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setBig(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [big])
  const card = (expanded: boolean) => <div className={'md-code' + (tree ? ' md-tree' : '') + (expanded ? ' md-code-big' : '')} onClick={expanded ? e => e.stopPropagation() : undefined}>
    <div className="md-code-hd">
      <span className="md-lang">{tree ? PLAIN : languageLabel(lang)}</span>
      <span className="md-code-acts">
        <button type="button" className="md-icon-btn" onClick={() => setBig(!expanded)} aria-label={expanded ? 'Cerrar' : 'Ampliar'} title={expanded ? 'Cerrar' : 'Ampliar'}>
          <Icon n={expanded ? 'x' : 'expand'} s={18} />
        </button>
        <CopyButton text={raw} label="Copiar código" />
      </span>
    </div>
    <pre><code>{children}</code></pre>
  </div>
  return <>
    {card(false)}
    {big && createPortal(<div className="md md-overlay" role="dialog" aria-modal aria-label={'Código ' + languageLabel(lang)} onClick={() => setBig(false)}>{card(true)}</div>, document.body)}
  </>
}

// Un árbol de directorios se reconoce por las líneas de conexión (├── └── │) o por el lenguaje "tree".
// Se muestra como texto sin formato, igual que en Claude.
const TREE_CHARS = /(├──|└──|│ |\|-- |`-- )/
export function isDirectoryTree(lang: string, raw: string) {
  const l = lang.toLowerCase()
  if (l === 'tree') return true
  if (l && !['text', 'txt', 'plaintext', 'bash', 'sh', 'shell', 'console'].includes(l)) return false
  const lines = raw.split('\n').filter(x => x.trim())
  return lines.length > 1 && lines.filter(x => TREE_CHARS.test(x)).length >= Math.max(1, Math.floor(lines.length / 2))
}
