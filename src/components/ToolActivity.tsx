import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ToolResult } from '../chat-contract'
import { loadToolResult } from '../chat-state'
import { Icon } from '../icons'
import { toast } from '../store'
import { callKey, callSegments, groupSegments, STATE, succeeded, type Segment, type ToolBlock } from '../tool-activity'
import { highlight } from './ApprovalCard'
import './tool-activity.css'

/** Where the results come from: the session on screen and what running commands have printed so far. */
export interface ActivitySource { session: string; outputs?: Record<string, { text: string; truncated: boolean }> }

function Line({ segments, state, open, toggle }: { segments: Segment[]; state?: string; open: boolean; toggle: () => void }) {
  return <button className="ta-line" aria-expanded={open} onClick={toggle}>
    {segments.map((part, i) => <span key={i} className={part.file ? 'ta-file' : undefined}>{part.text}</span>)}
    {state && <span>· {state}</span>}
    <Icon n={open ? 'chevD' : 'chevR'} s={11} />
  </button>
}

/** Asked for only when opened, and again when the call stops running. */
function useResult(source: ActivitySource, call: ToolBlock) {
  const [reply, setReply] = useState<{ result?: ToolResult; error?: string }>({})
  const running = call.tool.status === 'running'
  useEffect(() => {
    if (running) return
    let current = true
    void loadToolResult(source.session, call.entry, call.tool.id).then(next => { if (current) setReply(next) })
    return () => { current = false }
  }, [source.session, call.entry, call.tool.id, running])
  const printed = running ? source.outputs?.[call.tool.id] : undefined
  return { text: reply.result?.text ?? printed?.text, truncated: reply.result?.truncated ?? printed?.truncated ?? false, error: reply.error }
}

function Copy({ label, text, note }: { label: string; text: string; note?: string }) {
  return <button className="ib ta-copy" data-tip="Copiar" aria-label={label} onClick={() => { navigator.clipboard?.writeText(text); toast(note ?? 'Copiado') }}><Icon n="copy" s={15} /></button>
}

/** A long output scrolls inside its own height and fades where it goes on. */
function Output({ text, follow }: { text: string; follow: boolean }) {
  const box = useRef<HTMLPreElement>(null)
  const [more, setMore] = useState(false)
  const measure = () => { const at = box.current; if (at) setMore(at.scrollHeight - at.scrollTop - at.clientHeight > 2) }
  useLayoutEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
    measure()
  }, [text, follow])
  return <pre className="ta-out" data-more={more} ref={box} onScroll={measure} tabIndex={0}>{text}</pre>
}

/** The commands whose detail is on screen, so that one stopped while open stays open under its new line. */
const shown = new Set<string>()
export const commandShown = (entry: string, callId: string) => shown.has(entry + ':' + callId)

function Command({ source, call, titled }: { source: ActivitySource; call: ToolBlock; titled: boolean }) {
  const { text, truncated, error } = useResult(source, call)
  const key = callKey(call)
  useEffect(() => { shown.add(key); return () => { shown.delete(key) } }, [key])
  // What a stopped command left is never known to be all of it.
  const partial = truncated || !succeeded(call.tool.status)
  const command = call.tool.target ?? ''
  return <div className="ta-command">
    {titled && <div className="ta-title">PowerShell</div>}
    <div className="ta-block">
      <div className="ta-code"><span aria-hidden>&gt;</span><code>{highlight(command)}</code></div>
      <Copy label="Copiar comando" text={command} />
    </div>
    {(text || error) && <div className="ta-block">
      <Output text={text ?? error!} follow={call.tool.status === 'running'} />
      {text && <Copy label="Copiar resultado" text={text} note={partial ? 'Copiado: solo la salida disponible' : undefined} />}
    </div>}
  </div>
}

/** The other tools, and a call that did not succeed, open as the transcript already opens a record: its target and what came back. */
function Plain({ source, call }: { source: ActivitySource; call: ToolBlock }) {
  const { text, error } = useResult(source, call)
  return <div className="lineb ta-plain">
    {call.tool.target && <div>{call.tool.target}</div>}
    {(text || error) && <div className="ta-result">{text ?? error}</div>}
  </div>
}

function Detail({ source, call, titled }: { source: ActivitySource; call: ToolBlock; titled: boolean }) {
  return call.tool.name === 'powershell' && succeeded(call.tool.status)
    ? <Command source={source} call={call} titled={titled} /> : <Plain source={source} call={call} />
}

function Row({ source, call }: { source: ActivitySource; call: ToolBlock }) {
  const [open, setOpen] = useState(false)
  return <div className="ta-row">
    <Line segments={callSegments(call.tool)} open={open} toggle={() => setOpen(!open)} />
    {open && <Detail source={source} call={call} titled={false} />}
  </div>
}

/** One operation opens onto its detail; several, onto one row each. */
export function ToolGroup({ source, calls }: { source: ActivitySource; calls: ToolBlock[] }) {
  const [open, setOpen] = useState(false)
  const single = calls.length === 1 ? calls[0]! : undefined
  let content: ReactNode
  if (open) content = !single ? <div className="ta-box">{calls.map(call => <Row key={callKey(call)} source={source} call={call} />)}</div>
    : single.tool.name === 'powershell' ? <div className="ta-box"><Detail source={source} call={single} titled /></div>
    : <Detail source={source} call={single} titled={false} />
  return <div><Line segments={groupSegments(calls.map(call => call.tool))} open={open} toggle={() => setOpen(!open)} />{content}</div>
}

/** E5.1.3: a command interrupted after it started keeps its box, with what Pi's session recorded of it. */
export function StoppedCommand({ source, entry, callId, command }: { source: ActivitySource; entry: string; callId: string; command: string }) {
  const call: ToolBlock = { kind: 'tool', index: 0, entry, tool: { id: callId, name: 'powershell', target: command, status: 'unknown' } }
  return <div className="ta-box"><Command source={source} call={call} titled /></div>
}

export function ToolLine({ source, call }: { source: ActivitySource; call: ToolBlock }) {
  const [open, setOpen] = useState(false)
  const status = call.tool.status
  return <div>
    <Line segments={callSegments(call.tool)} state={status === 'done' || status === 'running' ? undefined : STATE[status]} open={open} toggle={() => setOpen(!open)} />
    {open && <Detail source={source} call={call} titled />}
  </div>
}
