import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { ChatApproval, ToolResult } from '../chat-contract'
import { loadToolResult } from '../chat-state'
import { hostsActivity, type ActivityClock } from '../activity-line'
import { ActivityLine } from './ActivityLine'
import { formatActiveTime } from '../execution-model'
import { Icon } from '../icons'
import { toast } from '../store'
import { callKey, callSegments, groupSegments, STATE, succeeded, type Segment, type ToolBlock } from '../tool-activity'
import { highlight } from './ApprovalCard'
import { FilePanel } from './FilePanel'
import './tool-activity.css'

/** Where the results come from: the session on screen and what running commands have printed so far. */
export interface ActivitySource { session: string; outputs?: Record<string, { text: string; truncated: boolean }>; /** E5.1.4: when each command in progress started to run. */ started?: Record<string, number>; /** E5.1.4: the run's activity, shown as the header of the tool in progress. */ activity?: { label: string; phase: string; clock: ActivityClock } }

/** The lines the user left open, so that the same operation stays open when its record takes another form. */
const openCalls = new Set<string>()
function useOpen(key: string | undefined): [boolean, () => void] {
  const [open, setOpen] = useState(() => !!key && openCalls.has(key))
  return [open, () => { if (key) { if (open) openCalls.delete(key); else openCalls.add(key) } setOpen(!open) }]
}

function Line({ segments, state, open, toggle, live }: { segments: Segment[]; state?: string; open: boolean; toggle: () => void; live?: ActivitySource['activity'] }) {
  if (live) return <ActivityLine {...live} open={open} toggle={toggle} />
  return <button className="ta-line" aria-expanded={open} onClick={toggle}>
    {segments.map((part, i) => <span key={i} className={part.file ? 'ta-file' : part.tone ? 'ta-' + part.tone : undefined}>{part.text}</span>)}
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
  return { preview: reply.result?.preview, loaded: !!(reply.result || reply.error), text: reply.result?.text ?? printed?.text, truncated: reply.result?.truncated ?? printed?.truncated ?? false, error: reply.error }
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

/** E5.1.4: how long a command has been running, counted from when it was let through. */
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 250)
    return () => window.clearInterval(timer)
  }, [])
  return <div className="ta-running">En ejecución · {formatActiveTime(Math.max(0, now - since))}</div>
}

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
    {call.tool.status === 'running' && source.started?.[call.tool.id] !== undefined && <Elapsed since={source.started[call.tool.id]!} />}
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

/** A finished write or edit opens onto what it did, as Pi recorded it; without enough of a record, onto what there is. */
function FileDetail({ source, call }: { source: ActivitySource; call: ToolBlock }) {
  const { preview, loaded } = useResult(source, call)
  if (preview) return <FilePanel {...preview} numbers />
  return loaded ? <Plain source={source} call={call} /> : null
}

function Detail({ source, call, titled }: { source: ActivitySource; call: ToolBlock; titled: boolean }) {
  const { name, status } = call.tool
  if (name === 'powershell' && succeeded(status)) return <Command source={source} call={call} titled={titled} />
  return (name === 'write' || name === 'edit') && status === 'done' ? <FileDetail source={source} call={call} /> : <Plain source={source} call={call} />
}

function Row({ source, call }: { source: ActivitySource; call: ToolBlock }) {
  const [open, toggle] = useOpen(callKey(call))
  return <div className="ta-row">
    <Line segments={callSegments(call.tool)} open={open} toggle={toggle} />
    {open && <Detail source={source} call={call} titled={false} />}
  </div>
}

/** One operation opens onto its detail; several, onto one row each. */
export function ToolGroup({ source, calls }: { source: ActivitySource; calls: ToolBlock[] }) {
  const single = calls.length === 1 ? calls[0]! : undefined
  const [open, toggle] = useOpen(single && callKey(single))
  let content: ReactNode
  if (open) content = !single ? <div className="ta-box">{calls.map(call => <Row key={callKey(call)} source={source} call={call} />)}</div>
    : single.tool.name === 'powershell' ? <div className="ta-box"><Detail source={source} call={single} titled /></div>
    : <Detail source={source} call={single} titled={false} />
  return <div><Line segments={groupSegments(calls.map(call => call.tool))} open={open} toggle={toggle} live={hostsActivity(calls.map(call => call.tool).filter(tool => tool.status === 'running')) ? source.activity : undefined} />{content}</div>
}

/** E5.1.3: a command interrupted after it started keeps its box, with what Pi's session recorded of it. */
export function StoppedCommand({ source, entry, callId, command }: { source: ActivitySource; entry: string; callId: string; command: string }) {
  const call: ToolBlock = { kind: 'tool', index: 0, entry, tool: { id: callId, name: 'powershell', target: command, status: 'unknown' } }
  return <div className="ta-box"><Command source={source} call={call} titled /></div>
}

/** While a write or an edit waits for its authorization: the line above the card, opening onto what it would do. */
export function PendingFile({ approval }: { approval: ChatApproval }) {
  const [open, toggle] = useOpen(approval.callId ? approval.entry + ':' + approval.callId : undefined)
  const path = approval.preview?.path ?? approval.requestedPath ?? ''
  const rows = approval.preview?.rows ?? []
  // Line numbers only for a file written from scratch: a change against what is there is shown without them.
  const numbers = approval.tool === 'write' && rows.every(row => row.type === 'add')
  return <div>
    <Line segments={[{ text: approval.tool === 'edit' ? 'Editando' : 'Escribiendo' }, { text: path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1), file: true }]} open={open} toggle={toggle} />
    {open && <FilePanel path={path} rows={rows} truncated={approval.preview?.truncated} omitted={approval.preview?.omitted} numbers={numbers} copy={approval.copy} />}
  </div>
}

export function ToolLine({ source, call }: { source: ActivitySource; call: ToolBlock }) {
  const [open, toggle] = useOpen(callKey(call))
  const status = call.tool.status
  return <div>
    <Line segments={callSegments(call.tool)} state={status === 'done' || status === 'running' ? undefined : STATE[status]} open={open} toggle={toggle} live={status === 'running' ? source.activity : undefined} />
    {open && <Detail source={source} call={call} titled />}
  </div>
}
