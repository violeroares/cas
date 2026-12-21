import { memo, useLayoutEffect, useRef, useState, forwardRef, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { highlight } from './markdown/Markdown'
import './user-text.css'

// Mensajes del usuario como los muestra Claude Desktop: solo negrita y cursiva con asteriscos, código, citas, listas
// numeradas y con asteriscos, y bloques de código cerrados. Todo lo demás queda tal como se escribió.

type Node = { type: string; value?: string; ordered?: boolean; children?: Node[]; position: { start: { offset: number; column: number }; end: { offset: number } } }

const parser = unified().use(remarkParse)
const BLOCKS = new Set(['code', 'blockquote', 'list'])

/** A fence is a card only once it is closed. */
function closedFence(slice: string) {
  const open = /^ {0,3}(`{3,}|~{3,})/.exec(slice)?.[1]
  const lines = slice.split('\n')
  return !!open && lines.length > 1 && new RegExp('^\\s*' + open[0] + '{' + open.length + ',}\\s*$').test(lines.at(-1)!)
}

function shown(node: Node, source: string) {
  const at = node.position.start.offset
  if (node.type === 'strong' || node.type === 'emphasis') return source[at] === '*'
  if (node.type === 'code') return closedFence(source.slice(at, node.position.end.offset))
  if (node.type === 'list') return node.children!.every(item => item.children?.length) && (node.ordered ? /^\d+\./.test(source.slice(at)) : source[at] === '*')
  return node.type === 'inlineCode' || node.type === 'blockquote'
}

const Fence = ({ source, edge }: { source: string; edge?: string }) => <ReactMarkdown rehypePlugins={[highlight]}
  components={{ pre: ({ children }) => <pre className="um-code" data-edge={edge}>{children}</pre> }}>{source}</ReactMarkdown>

function element(node: Node, source: string, key: number, edge: string | undefined): ReactNode {
  const { start, end } = node.position
  const slice = source.slice(start.offset, end.offset)
  if (node.type === 'inlineCode') return <code key={key}>{node.value}</code>
  if (node.type === 'strong') return <strong key={key}>{inline(source, start.offset + 2, end.offset - 2, node.children!)}</strong>
  if (node.type === 'emphasis') return <em key={key}>{inline(source, start.offset + 1, end.offset - 1, node.children!)}</em>
  if (node.type === 'code') return <Fence key={key} source={slice} edge={edge} />
  if (node.type === 'blockquote') return <blockquote key={key} data-edge={edge}>{render(slice.split('\n').map(line => line.replace(/^ {0,3}> ?/, '')).join('\n'))}</blockquote>
  const items = node.children!.map((item, i) => {
    // The item's own text, without its marker or the indentation that continues it.
    const first = item.children![0]!.position.start
    const indent = new RegExp('^ {0,' + (first.column - 1) + '}')
    const body = source.slice(first.offset, item.position.end.offset).split('\n').map((line, n) => n ? line.replace(indent, '') : line).join('\n')
    // The number the user typed, not one counted again.
    return <li key={i} value={node.ordered ? Number.parseInt(source.slice(item.position.start.offset), 10) : undefined}>{render(body)}</li>
  })
  return node.ordered ? <ol key={key} data-edge={edge}>{items}</ol> : <ul key={key} data-edge={edge}>{items}</ul>
}

/** The source between two offsets, with the shown elements in their place and everything else as typed. */
function inline(source: string, from: number, to: number, nodes: Node[], root = false): ReactNode[] {
  const out: ReactNode[] = []
  let at = from, afterBlock = false
  const literal = (end: number, beforeBlock: boolean) => {
    let text = source.slice(at, end)
    // A block keeps its distance with its own margin: the blank lines around it are not added to it.
    if (afterBlock) text = text.replace(/^\s*\n/, '')
    if (beforeBlock) text = text.replace(/\n\s*$/, '')
    if (text) out.push(text)
  }
  const visit = (node: Node) => {
    if (!shown(node, source)) {
      if (node.type !== 'code') node.children?.forEach(visit)
      return
    }
    const { start, end } = node.position
    const block = BLOCKS.has(node.type)
    const edge = !block || !root ? undefined : [start.offset === from && 'top', end.offset >= to && 'end'].filter(Boolean).join(' ') || undefined
    literal(start.offset, block)
    out.push(element(node, source, start.offset, edge))
    at = end.offset
    afterBlock = block
  }
  nodes.forEach(visit)
  literal(to, false)
  return out
}

function render(source: string, root = false) {
  return inline(source, 0, source.length, (parser.parse(source) as unknown as { children: Node[] }).children, root)
}

export const UserBody = memo(forwardRef<HTMLDivElement, { text: string }>(function UserBody({ text }, ref) {
  return <div className="um-body" ref={ref}>{render(text, true)}</div>
}))

// Calibrado en Claude Desktop: con líneas de 21 px, 14 se ven completas y 15 se contraen. El recorte, aparte, está en el CSS.
const COLLAPSE_ABOVE = 14.5 * 21
export const collapses = (height: number) => height > COLLAPSE_ABOVE

/** `fold` is «Plegar mensajes largos» (E5.1.4): off, the whole message is shown. */
export function UserText({ text, fold = true }: { text: string; fold?: boolean }) {
  const body = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  // The height on screen decides, so it follows the width of the window and whatever the message holds.
  useLayoutEffect(() => {
    const node = body.current!
    const measure = () => setLong(fold && collapses(node.offsetHeight))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, fold])
  return <>
    <div className={'um-clip' + (long && !open ? ' on' : '')}><UserBody ref={body} text={text} /></div>
    {long && <button type="button" className="um-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Mostrar menos' : 'Mostrar más'}</button>}
  </>
}
