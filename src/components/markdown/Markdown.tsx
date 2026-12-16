import { isValidElement, memo, useMemo, type ReactElement, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import { unified } from 'unified'
import { common } from 'lowlight'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import powershell from 'highlight.js/lib/languages/powershell'
import { Icon } from '../../icons'
import { CodeFrame, TreeLines, isDirectoryTree } from './CodeBlock'
import { prepareMarkdown } from './prepare'
import 'katex/dist/katex.min.css'
import './markdown.css'

// Renderizador de respuestas del asistente, reutilizable en Chat, Code, Duet y Proyectos.
//
// Seguridad: el HTML que llegue en la respuesta se muestra como texto y nunca se interpreta;
// los enlaces solo aceptan http, https y mailto; las imágenes no se descargan; KaTeX corre con trust: false.
// Nada del contenido se ejecuta.

type Node = { type: string; value?: string; children?: Node[]; position?: { start: { offset?: number }; end: { offset?: number } } }

// Convierte los nodos de HTML crudo en texto, para que se vean tal cual y no se pierdan ni se ejecuten.
// Un bloque HTML suelto se convierte en un párrafo, así conserva el espaciado del resto del texto.
const FLOW = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition'])
function remarkHtmlAsText() {
  const walk = (node: Node) => node.children?.forEach((child, i) => {
    if (child.type === 'html') node.children![i] = FLOW.has(node.type) ? { type: 'paragraph', children: [{ type: 'text', value: child.value }], position: child.position } : { ...child, type: 'text' }
    else walk(child)
  })
  return (tree: Node) => walk(tree)
}

const ImageGlyph = () => <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 2.5h11v11h-11zM2.5 11l3.5-3.5 3 3 2-2 2.5 2.5M10.5 6h.01" /></svg>

const SAFE_URL = /^(https?:|mailto:)/i
const urlTransform = (url: string) => SAFE_URL.test(url.trim()) ? url.trim() : ''

const remarkPlugins: Options['remarkPlugins'] = [[remarkGfm, { singleTilde: false }], [remarkMath, { singleDollarTextMath: false }], remarkHtmlAsText]
const rehypePlugins: Options['rehypePlugins'] = [
  [rehypeHighlight, { detect: false, languages: { ...common, dockerfile, powershell }, plainText: ['text', 'txt', 'plaintext', 'tree', 'console'] }],
  [rehypeKatex, { throwOnError: false, strict: 'ignore', trust: false, errorColor: 'var(--muted)', output: 'htmlAndMathml' }],
]

type HastNode = { type: string; value?: string; tagName?: string; properties?: { className?: unknown }; children?: HastNode[] }
const hastText = (n: HastNode): string => n.type === 'text' ? n.value ?? '' : (n.children ?? []).map(hastText).join('')

const components: Components = {
  pre({ node, children }) {
    const code = (node?.children?.[0] ?? null) as HastNode | null
    const classes = Array.isArray(code?.properties?.className) ? code!.properties!.className as string[] : []
    const lang = classes.find(c => c.startsWith('language-'))?.slice(9) ?? ''
    const raw = code ? hastText(code).replace(/\n$/, '') : ''
    if (isDirectoryTree(lang, raw)) return <CodeFrame lang={lang} raw={raw} tree><TreeLines raw={raw} /></CodeFrame>
    const inner = isValidElement(children) ? (children as ReactElement<{ children?: ReactNode }>).props.children : children
    return <CodeFrame lang={lang} raw={raw}>{inner}</CodeFrame>
  },
  table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
  a({ href, children }) {
    if (!href) return <span className="md-link-pending">{children}</span>
    return <a href={href} target="_blank" rel="noopener noreferrer" title={href}>{children}</a>
  },
  img({ src, alt }) {
    const label = alt || 'Imagen'
    const url = typeof src === 'string' ? src : ''
    return url ? <a className="md-img" href={url} target="_blank" rel="noopener noreferrer" title={url}><ImageGlyph />{label}</a>
      : <span className="md-img"><ImageGlyph />{label}</span>
  },
  input({ type, checked }) {
    if (type !== 'checkbox') return null
    return <span className={'md-check' + (checked ? ' on' : '')} role="checkbox" aria-checked={!!checked} aria-disabled>{checked && <Icon n="check" s={11} />}</span>
  },
}

const Block = memo(function Block({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components} urlTransform={urlTransform}>{text}</ReactMarkdown>
})

// Divide el texto en bloques de primer nivel (párrafos, listas, tablas, código…). Cada bloque se renderiza
// por separado y se memoiza, así durante el streaming solo se vuelve a procesar el último bloque.
const splitter = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).use(remarkMath, { singleDollarTextMath: false })
function splitBlocks(src: string): string[] {
  const tree = splitter.parse(src) as Node
  const nodes = tree.children ?? []
  // Las definiciones de enlaces y notas al pie se resuelven en todo el documento: en ese caso no se divide.
  if (nodes.some(n => n.type === 'definition' || n.type === 'footnoteDefinition')) return [src]
  const blocks: string[] = []
  for (let i = 0; i < nodes.length; i++) {
    const start = nodes[i].position?.start.offset, end = nodes[i + 1]?.position?.start.offset ?? src.length
    if (start === undefined || end === undefined) return [src]
    blocks.push(src.slice(i === 0 ? 0 : start, end))
  }
  return blocks.length ? blocks : [src]
}

export interface MarkdownProps {
  /** Texto Markdown de la respuesta, completo o parcial. */
  text: string
  /** true mientras la respuesta llega por streaming: completa la sintaxis abierta al final del texto. */
  streaming?: boolean
  className?: string
}

export const Markdown = memo(function Markdown({ text, streaming = false, className }: MarkdownProps) {
  const blocks = useMemo(() => splitBlocks(prepareMarkdown(text, streaming)), [text, streaming])
  return <div className={'md' + (className ? ' ' + className : '')}>{blocks.map((b, i) => <Block key={i} text={b} />)}</div>
})
