import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from '../icons'
import { toast } from '../store'
import type { AttachmentCopy, ChatAttachment } from '../chat-contract'
import { Markdown } from './markdown/Markdown'
import './attachments.css'

// Tarjetas y vista previa de adjuntos de Chat, compartidas por el Composer y el historial.
//
// Seguridad: el contenido de los documentos se muestra como texto (o con el renderizador de Markdown, que no
// interpreta HTML ni carga recursos remotos). Nada se ejecuta. Las copias se guardan mediante el diálogo nativo.

const extension = (name: string) => /\.([^.\s\\/]{1,10})$/.exec(name)?.[1] ?? ''
export const fileKind = (name: string) => extension(name).toUpperCase()
export const displayName = (name: string) => {
  const ext = extension(name)
  return ext && name.length > ext.length + 1 ? name.slice(0, -(ext.length + 1)) : name
}
export const lineCount = (text: string) => {
  if (!text) return 0
  const lines = text.split(/\r\n|\r|\n/).length
  return /(\r\n|\r|\n)$/.test(text) ? lines - 1 : lines
}
export const formatLines = (lines: number) => lines === 1 ? '1 línea' : `${lines.toLocaleString('es-AR')} líneas`
export const formatSize = (bytes: number) => {
  const one = { maximumFractionDigits: 1 }
  if (bytes < 1000) return `${bytes} B`
  if (bytes < 1_000_000) return `${(bytes / 1000).toLocaleString('es-AR', one)} kB`
  return `${(bytes / 1_000_000).toLocaleString('es-AR', one)} MB`
}
const utf8 = (text: string) => new TextEncoder().encode(text)
const fromBase64 = (data: string) => Uint8Array.from(atob(data), char => char.charCodeAt(0))
const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name)
const IMAGE_EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
/** Un adjunto histórico puede haberse redimensionado y cambiado de formato: la copia lleva la extensión real. */
const copyName = (name: string, mimeType?: string) => {
  const real = mimeType && IMAGE_EXTENSIONS[mimeType]
  if (!real) return name
  const current = extension(name).toLowerCase()
  if (current === real || (real === 'jpg' && current === 'jpeg')) return name
  return (current ? name.slice(0, -(current.length + 1)) : name) + '.' + real
}

export interface PreviewItem {
  name: string
  kind: 'document' | 'image'
  /** Contenido conocido de un documento. */
  text?: string
  /** Lectura diferida del contenido de un documento del borrador. */
  readText?: () => Promise<string>
  /** Imagen original del borrador, mostrada a resolución completa. */
  blob?: Blob
  src?: string
  mimeType?: string
  size?: number
  /** Motivo por el que no hay vista previa. */
  unavailable?: string
  historical?: boolean
  bytes: () => Promise<Uint8Array>
}

/** Elementos de vista previa del contenido persistido de un mensaje, sin depender de la ubicación original. */
export function historyItem(attachment: ChatAttachment): PreviewItem {
  const { name, image, text } = attachment
  if (image) {
    const data = image.data
    return { name, kind: 'image', historical: true, src: `data:${image.mimeType};base64,${data}`, mimeType: image.mimeType,
      size: Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0),
      bytes: async () => fromBase64(data) }
  }
  return { name, kind: 'document', historical: true, text, size: text === undefined ? undefined : utf8(text).byteLength,
    unavailable: text === undefined ? 'El contenido de este documento no está disponible en el historial.' : undefined,
    bytes: async () => utf8(text ?? '') }
}

// Una sola vista previa abierta a la vez, para toda la aplicación.
type Preview = { items: PreviewItem[]; index: number; opener: HTMLElement | null }
let preview: Preview | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const publish = (next: Preview | null) => { preview = next; for (const listener of listeners) listener() }
export function openAttachmentPreview(items: PreviewItem[], index: number, opener?: HTMLElement | null) {
  if (items[index]) publish({ items, index, opener: opener ?? (document.activeElement as HTMLElement | null) })
}
export const closeAttachmentPreview = () => publish(null)

const DocIcon = ({ name }: { name: string }) => <span className="doc-ico" aria-hidden>
  <i /><i /><i /><i /><b>{fileKind(name).slice(0, 4)}</b>
</span>

/** Tarjeta de documento: la tarjeta completa abre la vista previa; el botón de quitar es independiente. */
export function DocumentCard({ name, lines, variant, onOpen, onRemove }: {
  name: string; lines?: number; variant: 'composer' | 'history'
  onOpen: (opener: HTMLElement) => void; onRemove?: () => void
}) {
  return <span className={'att doc ' + variant} title={name}>
    <button type="button" className="att-open" aria-label={'Abrir vista previa de ' + name} onClick={event => onOpen(event.currentTarget)}>
      <DocIcon name={name} />
      <span className="att-tx"><span className="att-nm">{displayName(name)}</span>
        {lines !== undefined && <span className="att-sub">{formatLines(lines)}</span>}</span>
    </button>
    {onRemove && <button type="button" className="att-x" aria-label={'Quitar ' + name} onClick={onRemove}><Icon n="x" s={12} /></button>}
  </span>
}

/** Adjuntos de un mensaje enviado, por encima de la burbuja y alineados a la derecha. */
export function MessageAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  const items = attachments.map(historyItem)
  const images = items.filter(item => item.kind === 'image')
  const open = (item: PreviewItem, opener: HTMLElement) => item.kind === 'image'
    ? openAttachmentPreview(images, images.indexOf(item), opener)
    : openAttachmentPreview([item], 0, opener)
  return <div className="um-atts">{items.map((item, i) => item.kind === 'image'
    ? <button key={i} type="button" className="um-img" aria-label={'Abrir vista previa de ' + item.name} title={item.name}
      onClick={event => open(item, event.currentTarget)}><img src={item.src} alt={item.name} /></button>
    : <DocumentCard key={i} name={item.name} variant="history" onOpen={opener => open(item, opener)} />)}</div>
}

export function AttachmentPreviewHost() {
  const current = useSyncExternalStore(subscribe, () => preview)
  return current ? <PreviewDialog key={current.items.map(item => item.name).join('/') + current.index} {...current} /> : null
}

const focusable = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(
  'button:not(:disabled), [href], input, textarea, select, [tabindex]:not([tabindex="-1"])'))
  .filter(element => element.getClientRects().length > 0)

function PreviewDialog({ items, index, opener }: Preview) {
  const [at, setAt] = useState(index)
  const item = items[at] ?? items[0]
  const dialog = useRef<HTMLDivElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const saving = useRef(false)
  const [announcement, announce] = useState('')
  const close = closeAttachmentPreview
  const move = (step: number) => setAt(value => Math.min(items.length - 1, Math.max(0, value + step)))
  useLayoutEffect(() => {
    const element = overlay.current
    const background = Array.from(element?.parentElement?.children ?? []).filter(
      (sibling): sibling is HTMLElement => sibling instanceof HTMLElement && sibling !== element && !sibling.inert)
    background.forEach(sibling => { sibling.inert = true })
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus()
    return () => {
      background.forEach(sibling => { sibling.inert = false })
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [opener])
  useEffect(() => {
    // Escape cierra la vista previa antes que cualquier otro atajo de la aplicación.
    const keys = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      close()
    }
    window.addEventListener('keydown', keys, true)
    return () => window.removeEventListener('keydown', keys, true)
  }, [close])
  const trap = (event: ReactKeyboardEvent) => {
    // Los atajos del Composer y de la aplicación no actúan detrás de la vista previa.
    event.stopPropagation()
    if (event.key === 'Tab' && dialog.current) {
      const list = focusable(dialog.current)
      if (!list.length) { event.preventDefault(); return }
      const first = list[0], last = list[list.length - 1]
      if (event.shiftKey && (document.activeElement === first || !dialog.current.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.current.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    } else if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault()
    } else if (item.kind === 'image' && items.length > 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
        !event.ctrlKey && !event.metaKey &&
        !(event.target instanceof HTMLButtonElement && event.target.closest('.ap-seg'))) {
      event.preventDefault()
      move(event.key === 'ArrowLeft' ? -1 : 1)
    }
  }
  const save = async () => {
    if (saving.current) return
    const desktop = (window as Window & { desktop?: { saveAttachment?: (copy: AttachmentCopy) => Promise<string> } }).desktop
    if (!desktop?.saveAttachment) { toast('Abrí CAS en Electron para guardar una copia.'); return }
    saving.current = true
    announce('')
    try {
      const result = await desktop.saveAttachment({ name: copyName(item.name, item.mimeType), bytes: await item.bytes() })
      const message = result === 'saved' ? 'Copia guardada' : result === 'error' ? 'No se pudo guardar la copia.' : ''
      if (message) { toast(message); announce(message) }
    } catch { toast('No se pudo guardar la copia.'); announce('No se pudo guardar la copia.') }
    finally { saving.current = false }
  }
  const titleId = 'ap-title'
  return <div ref={overlay} className="overlay ap-overlay" onMouseDown={event => event.target === event.currentTarget && close()}
    onPaste={event => event.stopPropagation()} onDrop={event => { event.preventDefault(); event.stopPropagation() }}
    onDragOver={event => event.stopPropagation()}>
    <div ref={dialog} className={'modal ap ' + (item.kind === 'image' ? 'ap-image' : 'ap-doc')} role="dialog" aria-modal="true"
      aria-labelledby={titleId} tabIndex={-1} onKeyDown={trap}>
      {item.kind === 'image'
        ? <ImageView key={at} item={item} position={at} total={items.length} move={move} save={save} titleId={titleId} />
        : <DocumentView item={item} save={save} titleId={titleId} />}
      <span className="ap-announcement" role="status">{announcement}</span>
    </div>
  </div>
}

const CloseButton = () => <button type="button" className="ib" aria-label="Cerrar" data-tip="Cerrar" data-tipr="" onClick={closeAttachmentPreview}><Icon n="x" s={18} /></button>
const SaveButton = ({ save }: { save: () => void }) => <button type="button" className="ib" aria-label="Guardar una copia" data-tip="Guardar una copia" data-tipr="" onClick={save}><Icon n="download" s={16} /></button>

function DocumentView({ item, save, titleId }: { item: PreviewItem; save: () => void; titleId: string }) {
  const [text, setText] = useState<string | undefined>(item.text)
  const [failed, setFailed] = useState(false)
  const markdown = isMarkdown(item.name)
  const [source, setSource] = useState(false)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (text !== undefined || !item.readText) return
    let alive = true
    item.readText().then(value => { if (alive) setText(value) }, () => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [item, text])
  useLayoutEffect(() => { body.current?.focus({ preventScroll: true }) }, [source, text === undefined])
  const reason = item.unavailable ?? (failed ? 'No se pudo leer el archivo.' : undefined)
  const meta = [item.size !== undefined && formatSize(item.size), text !== undefined && formatLines(lineCount(text)),
    item.historical && 'Copia del historial en UTF-8'].filter(Boolean)
  const copy = () => {
    if (text === undefined) return
    void navigator.clipboard?.writeText(text).then(() => toast('Copiado'), () => toast('No se pudo copiar'))
  }
  return <>
    <div className="ap-hd">
      <div className="ap-ttl"><h2 id={titleId}>{item.name}</h2>
        {meta.length > 0 && <div className="ap-meta">{meta.map((part, i) => <span key={i}>{part}</span>)}</div>}</div>
      {markdown && text !== undefined && <div className="ap-seg" role="group" aria-label="Modo de lectura">
        <button type="button" aria-pressed={!source} onClick={() => setSource(false)}>Vista previa</button>
        <button type="button" aria-pressed={source} onClick={() => setSource(true)}>{item.historical ? 'Texto guardado' : 'Texto original'}</button></div>}
      {text !== undefined && <button type="button" className="ib" aria-label="Copiar contenido" data-tip="Copiar" data-tipr="" onClick={copy}><Icon n="copy" s={16} /></button>}
      {!reason && <SaveButton save={save} />}
      <CloseButton />
    </div>
    {reason ? <div className="ap-empty" ref={body} tabIndex={0}>{reason}</div>
      : text === undefined ? <div className="ap-empty" ref={body} tabIndex={0}>Cargando…</div>
      : markdown && !source ? <div className="ap-body ap-md" ref={body} tabIndex={0} role="document" aria-label={'Contenido de ' + item.name}><Markdown text={text} /></div>
      : <div className="ap-body" ref={body} tabIndex={0} role="document" aria-label={'Contenido de ' + item.name}><pre className="ap-text">{text}</pre></div>}
  </>
}

const MIN_ZOOM = .1, MAX_ZOOM = 8, STEP = 1.25

function ImageView({ item, position, total, move, save, titleId }: {
  item: PreviewItem; position: number; total: number; move: (step: number) => void; save: () => void; titleId: string
}) {
  const [src, setSrc] = useState(item.src)
  const [natural, setNatural] = useState<{ w: number; h: number }>()
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [broken, setBroken] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!item.blob) return
    const url = URL.createObjectURL(item.blob)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [item.blob])
  useLayoutEffect(() => { stage.current?.focus({ preventScroll: true }) }, [item])
  const fitted = () => {
    const shown = image.current?.getBoundingClientRect()
    return natural && shown?.width ? shown.width / natural.w : 1
  }
  const current = zoom === 'fit' ? fitted() : zoom
  const zoomTo = (next: number) => setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next * 100) / 100)))
  const keys = (event: ReactKeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomTo(current * STEP) }
    else if (event.key === '-') { event.preventDefault(); zoomTo(current / STEP) }
    else if (event.key === '0') { event.preventDefault(); setZoom('fit') }
  }
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      zoomTo(current * (event.deltaY < 0 ? STEP : 1 / STEP))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  })
  const percent = Math.round(current * 100) + ' %'
  const meta = [total > 1 && `${position + 1} de ${total}`, natural && `${natural.w} × ${natural.h}`,
    item.size !== undefined && formatSize(item.size), item.historical && 'Copia del historial · puede estar redimensionada'].filter(Boolean)
  return <>
    <div className="ap-hd">
      <div className="ap-ttl"><h2 id={titleId}>{item.name}</h2>
        {meta.length > 0 && <div className="ap-meta">{meta.map((part, i) => <span key={i}>{part}</span>)}</div>}</div>
      <div className="ap-zoom" role="group" aria-label="Zoom">
        <button type="button" className="ib" aria-label="Alejar" data-tip="Alejar" disabled={broken || current <= MIN_ZOOM} onClick={() => zoomTo(current / STEP)}><Icon n="minus" s={16} /></button>
        <button type="button" className="ap-pct" aria-label={zoom === 'fit' ? 'Ver a tamaño real' : 'Ajustar a la ventana'} data-tip={zoom === 'fit' ? 'Tamaño real' : 'Ajustar'}
          disabled={broken} onClick={() => setZoom(zoom === 'fit' ? 1 : 'fit')}>{zoom === 'fit' ? 'Ajustar' : percent}</button>
        <button type="button" className="ib" aria-label="Acercar" data-tip="Acercar" disabled={broken || current >= MAX_ZOOM} onClick={() => zoomTo(current * STEP)}><Icon n="plus" s={16} /></button>
      </div>
      {!broken && <SaveButton save={save} />}
      <CloseButton />
    </div>
    <div className="ap-view"><div className={'ap-stage' + (zoom === 'fit' ? ' fit' : '')} ref={stage} tabIndex={0} onKeyDown={keys}
      aria-label={'Imagen ' + item.name} onDoubleClick={() => setZoom(zoom === 'fit' ? 1 : 'fit')}>
      {broken ? <div className="ap-empty">No se pudo mostrar la imagen.</div>
        : <img ref={image} src={src} alt={item.name} draggable={false}
          style={zoom === 'fit' || !natural ? undefined : { width: natural.w * zoom, height: natural.h * zoom }}
          onLoad={event => setNatural({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
          onError={() => setBroken(true)} />}
      </div>
      {total > 1 && <>
        <button type="button" className="ap-nav prev" aria-label="Imagen anterior" disabled={position === 0} onClick={() => move(-1)}><Icon n="chevL" s={16} /></button>
        <button type="button" className="ap-nav next" aria-label="Imagen siguiente" disabled={position === total - 1} onClick={() => move(1)}><Icon n="chevR" s={16} /></button>
      </>}
    </div>
  </>
}
