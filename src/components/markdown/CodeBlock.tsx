import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../icons'

// Nombres visibles de los lenguajes más comunes. El resto se muestra tal como lo escribió el modelo.
const LABELS: Record<string, string> = {
  js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', ps: 'powershell', ps1: 'powershell',
  yml: 'yaml', md: 'markdown', rb: 'ruby', rs: 'rust', cs: 'c#', csharp: 'c#', cpp: 'c++', kt: 'kotlin', txt: 'texto', text: 'texto', plaintext: 'texto', tree: 'árbol',
}
export const languageLabel = (lang: string) => LABELS[lang.toLowerCase()] ?? lang.toLowerCase()

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    try { await navigator.clipboard.writeText(text) } catch {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove()
    }
    setDone(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setDone(false), 1600)
  }
  return <button type="button" className="md-copy" onClick={copy} aria-label={done ? 'Copiado' : 'Copiar código'}>
    <Icon n={done ? 'check' : 'copy'} s={13} /><span>{done ? 'Copiado' : 'Copiar'}</span>
  </button>
}

// Contenedor común de bloques de código y árboles: cabecera con el lenguaje y botón Copiar.
export function CodeFrame({ lang, raw, tree, children }: { lang: string; raw: string; tree?: boolean; children: ReactNode }) {
  return <div className={'md-code' + (tree ? ' md-tree' : '')}>
    <div className="md-code-hd"><span className="md-lang">{tree ? 'árbol' : lang ? languageLabel(lang) : 'texto'}</span><CopyButton text={raw} /></div>
    <pre><code>{children}</code></pre>
  </div>
}

// Un árbol de directorios se reconoce por las líneas de conexión (├── └── │) o por el lenguaje "tree".
const TREE_CHARS = /(├──|└──|│ |\|-- |`-- )/
export function isDirectoryTree(lang: string, raw: string) {
  const l = lang.toLowerCase()
  if (l === 'tree') return true
  if (l && !['text', 'txt', 'plaintext', 'bash', 'sh', 'shell', 'console'].includes(l)) return false
  const lines = raw.split('\n').filter(x => x.trim())
  return lines.length > 1 && lines.filter(x => TREE_CHARS.test(x)).length >= Math.max(1, Math.floor(lines.length / 2))
}

// Colorea las líneas de conexión con un tono tenue, las carpetas con peso medio y los comentarios en gris.
export function TreeLines({ raw }: { raw: string }) {
  return <>{raw.split('\n').map((line, i, all) => {
    const m = line.match(/^([\s│├└─|`\-]*)(.*)$/) ?? ['', '', line]
    const [name, comment] = splitComment(m[2])
    const dir = /\/$/.test(name.trim()) || (i === 0 && !m[1] && all.length > 1)
    return <span key={i} className="md-tree-line">
      {m[1] && <span className="md-tree-guide">{m[1]}</span>}
      <span className={dir ? 'md-tree-dir' : undefined}>{name}</span>
      {comment && <span className="md-tree-note">{comment}</span>}
      {i < all.length - 1 && '\n'}
    </span>
  })}</>
}
function splitComment(s: string): [string, string] {
  const i = s.search(/\s(#|\/\/|←|<-)\s/)
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i)]
}
