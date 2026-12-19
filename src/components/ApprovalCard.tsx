import { useEffect, useRef, useState } from 'react'
import { MAX_APPROVAL_NOTE_CHARS, type ApprovalDecision, type ChatApproval } from '../chat-contract'
import { Icon } from '../icons'
import { getState, setPref, useS } from '../store'
import './approval-card.css'
import './execution-status.css'

/** Splits an absolute path into the folder (with its separator) and the file name. */
const split = (value: string) => { const at = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/')); return { folder: value.slice(0, at + 1), name: value.slice(at + 1) } }
const SIGN = { add: '+', del: '-', ctx: ' ', gap: ' ' } as const

type Action = 'once' | 'always' | 'auto'
const LABEL: Record<Action, string> = { once: 'Permitir una vez', always: 'Permitir siempre', auto: 'Permitir y cambiar a Automático' }
/** Shortcut of each action, as keys on the main button and as text in the menu. */
const KEYS: Record<Action, string[]> = { once: ['Ctrl'], always: ['Ctrl', 'Mayús'], auto: [] }
const SHORTCUT: Record<Action, string> = { once: 'Ctrl+Enter', always: 'Ctrl+Mayús+Enter', auto: '' }

/** PowerShell colouring for display only: command names and quoted strings. */
function highlight(command: string) {
  const parts = command.split(/("(?:[^"`]|`.)*"|'(?:[^']|'')*'|(?<![\w\\/.-])[A-Z][a-z]+-[A-Z][A-Za-z]+\b)/g)
  return parts.map((part, i) => i % 2 ? <span key={i} className={/^["']/.test(part) ? 'apc-str' : 'apc-cmd'}>{part}</span> : part)
}

/** The authorization card of a file write or edit, or of a command: what it will do, the decision and the note that replaces the operation. */
export function ApprovalCard({ approval, decide }: { approval: ChatApproval; decide: (decision: ApprovalDecision) => void }) {
  const [menu, setMenu] = useState(false)
  const [noting, setNoting] = useState(false)
  const [note, setNote] = useState('')
  const [sent, setSent] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  const answer = (decision: ApprovalDecision) => { if (sent) return; setSent(true); setMenu(false); decide(decision) }
  const command = approval.tool === 'powershell'
  const available: Action[] = ['once', ...(approval.always ? ['always' as const] : []), ...(approval.automatic ? ['auto' as const] : [])]
  // The last way of authorizing the user chose is offered as the main button. It only places the button: nothing is authorized until it is pressed.
  const last = useS(s => s.prefs.approvalAction) as Action | undefined
  const main: Action = last && available.includes(last) ? last : 'once'
  const allow = (action: Action) => {
    if (sent || !available.includes(action)) return
    setPref('approvalAction', action)
    answer(action === 'once' ? { accept: true } : action === 'auto' ? { accept: true, mode: 'Automático' }
      : approval.always === 'edits' ? { accept: true, mode: 'Aceptar ediciones' } : { accept: true, save: true })
  }
  const describe = (action: Action) => action === 'always' ? approval.always === 'edits' ? 'Cambia esta sesión al\nmodo “Aceptar ediciones”' : 'Se guarda en la\nconfiguración local del\nproyecto'
    : action === 'auto' ? 'El modo automático revisa el resto de esta sesión.' : ''
  const file = split(approval.preview?.path ?? approval.requestedPath ?? '')
  const rows = approval.preview?.rows ?? []
  // A diff with only additions (a new file) reads as in the reference: the line number and the text, without signs.
  const signs = rows.some(row => row.type === 'del' || row.type === 'ctx')
  useEffect(() => {
    if (noting) return
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && menu) { event.preventDefault(); event.stopPropagation(); setMenu(false); return }
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat || getState().modal) return
      event.preventDefault(); event.stopPropagation()
      allow(event.shiftKey ? 'always' : 'once')
    }
    addEventListener('keydown', keys, true)
    return () => removeEventListener('keydown', keys, true)
  })
  useEffect(() => {
    if (!menu) return
    card.current?.querySelector('.apc-menu')?.scrollIntoView({ block: 'nearest' })
    const outside = (event: MouseEvent) => { if (!(event.target as HTMLElement).closest('.apc-split,.apc-menu')) setMenu(false) }
    addEventListener('mousedown', outside)
    return () => removeEventListener('mousedown', outside)
  }, [menu])
  const send = () => { if (note.trim()) answer({ accept: false, note: note.trim() }) }
  return <div className="apc" ref={card} role="group" aria-label="Autorización">
    <div className="apc-head">{command ? '¿Permitir que CAS ejecute este comando?' : `¿Permitir que CAS ${approval.tool === 'edit' ? 'edite' : 'escriba en'} ${file.name}?`}</div>
    <div className="apc-body">
      {command ? <>
        {approval.description && <div className="apc-desc">{approval.description}</div>}
        <div className="apc-code"><Icon n="chevR" s={11} /><code>{highlight(approval.requestedCommand ?? '')}</code></div>
      </> : <div className="apc-path"><span>{file.folder}</span><b>{file.name}</b></div>}
      {rows.length > 0 && <div className="apc-diff">{rows.map((row, i) => <div key={i} className={'apc-row apc-' + row.type}>
        <span className="apc-n">{row.line ?? ''}</span>{signs && <span className="apc-s">{SIGN[row.type]}</span>}<span className="apc-t">{row.text}</span></div>)}
        {approval.preview?.truncated && <div className="apc-row apc-gap"><span className="apc-n" /><span className="apc-t">La vista previa está recortada.</span></div>}</div>}
      {noting ? <>
        <input className="apc-note" autoFocus value={note} maxLength={MAX_APPROVAL_NOTE_CHARS} placeholder="Dile a CAS qué hacer en su lugar" aria-label="Dile a CAS qué hacer en su lugar"
          onChange={event => setNote(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
        <div className="apc-acts apc-start"><button className="apc-btn" onClick={() => { setNoting(false); setNote('') }} disabled={sent}>Atrás</button>
          <button className="apc-btn" onClick={send} disabled={sent || !note.trim()}>Denegar y enviar</button></div>
      </> : <div className="apc-acts">
        <button className="apc-btn" onClick={() => { setMenu(false); setNoting(true) }} disabled={sent}>{main === 'once' ? 'Agregar nota' : 'Nota'}</button>
        <button className="apc-btn" onClick={() => answer({ accept: false })} disabled={sent}>Denegar</button>
        <div className="apc-split">
          <button className="apc-main" onClick={() => allow(main)} disabled={sent}>{LABEL[main]}{KEYS[main].map(key => <kbd key={key}>{key}</kbd>)}{KEYS[main].length > 0 && <kbd><Icon n="enter" s={11} /></kbd>}</button>
          <button className="apc-more" aria-label="Más opciones" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(open => !open)} disabled={sent}><Icon n="chevD" s={12} /></button>
          {menu && <div className="apc-menu" role="menu">
            {available.filter(action => action !== main).map(action => <button key={action} role="menuitem" onClick={() => allow(action)}>
              <span className="apc-l">{LABEL[action]}{SHORTCUT[action] && <span className="apc-k">{SHORTCUT[action]}</span>}</span>{describe(action) && <small>{describe(action)}</small>}</button>)}
          </div>}
        </div>
      </div>}
    </div>
  </div>
}

/** What is waiting for authorization, above its card. A command without a description from the model shows no line: none is made up. */
export function PendingActivity({ approval }: { approval: ChatApproval }) {
  const [open, setOpen] = useState(false)
  const command = approval.tool === 'powershell'
  const target = command ? approval.requestedCommand ?? '' : approval.preview?.path ?? approval.requestedPath ?? ''
  if (command && !approval.description) return null
  return <div><button className="line apc-denied" aria-expanded={open} onClick={() => setOpen(!open)}>
    {command ? <><span className="exec-mark" data-active aria-hidden />{approval.description}</> : <>{approval.tool === 'edit' ? 'Editando' : 'Escribiendo'}<span className="apc-f">{split(target).name}</span></>}<Icon n={open ? 'chevD' : 'chevR'} s={11} /></button>
    {open && <div className="lineb">{target}</div>}</div>
}

const INTERRUPTED = { 'not-run': 'Interrumpido · sin ejecutar', unconfirmed: 'Interrumpido · ejecución no confirmada', unknown: 'Interrumpido · resultado desconocido' }

/** The record of a denied or interrupted operation in the transcript. */
export function DeniedOperation({ tool, path, description, interrupted }: { tool: 'write' | 'edit' | 'powershell'; path: string; description?: string; interrupted?: keyof typeof INTERRUPTED }) {
  const [open, setOpen] = useState(false)
  return <div><button className="line apc-denied" aria-expanded={open} onClick={() => setOpen(!open)}>
    {tool === 'powershell' ? <span className="apc-f">{description || 'Comando'}</span> : <>{tool === 'edit' ? 'Editando' : 'Escribiendo'}<span className="apc-f">{split(path).name}</span></>}{interrupted ? INTERRUPTED[interrupted] : 'Denegado'}<Icon n={open ? 'chevD' : 'chevR'} s={11} /></button>
    {open && <div className="lineb">{path}</div>}</div>
}
