import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../icons'

// Nombres visibles de los lenguajes más comunes. El resto se muestra tal como lo escribió el modelo.
const LABELS: Record<string, string> = {
  js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', ps: 'powershell', ps1: 'powershell',
  yml: 'yaml', md: 'markdown', rb: 'ruby', rs: 'rust', cs: 'c#', csharp: 'c#', cpp: 'c++', kt: 'kotlin', txt: 'texto', text: 'texto', plaintext: 'texto', tree: 'árbol',
}
export function languageLabel(lang: string) {
  const name = lang.toLowerCase()
  return Object.hasOwn(LABELS, name) ? LABELS[name] : name
}

export function CopyButton({ text, label }: { text: string | (() => string); label: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  const [pending, setPending] = useState(false)
  const timer = useRef<number>()
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const copy = async () => {
    window.clearTimeout(timer.current)
    setStatus('idle')
    setPending(true)
    try {
      await navigator.clipboard.writeText(typeof text === 'function' ? text() : text)
      setStatus('copied')
    } catch {
      setStatus('failed')
    } finally {
      setPending(false)
      timer.current = window.setTimeout(() => setStatus('idle'), 1600)
    }
  }
  const result = status === 'copied' ? 'Copiado' : status === 'failed' ? 'No se pudo copiar' : ''
  return <span>
    <button type="button" className={'md-icon-btn md-copy' + (status === 'copied' ? ' done' : '')}
      onClick={copy} disabled={pending} aria-label={result || label} title={result || label}>
      <Icon n={status === 'copied' ? 'check' : status === 'failed' ? 'warn' : 'copy'} s={18} />
    </button>
    <span className="md-status" role="status">{result}</span>
  </span>
}

// Contenedor común de bloques de código y árboles: cabecera con el lenguaje y botón Copiar.
export function CodeFrame({ lang, raw, tree, children }: { lang: string; raw: string; tree?: boolean; children: ReactNode }) {
  return <div className={'md-code' + (tree ? ' md-tree' : '')} data-lang={lang.toLowerCase() || undefined}>
    <div className="md-code-hd"><span className="md-lang">{tree ? 'Árbol de directorios' : lang ? languageLabel(lang) : 'Texto sin formato'}</span><CopyButton text={raw} label="Copiar código" /></div>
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
