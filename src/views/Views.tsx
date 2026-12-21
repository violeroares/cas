import { TodoList, type TodoAppearance } from '../components/TodoList'
import { unarchiveConv } from '../session-close'
import '../components/close-session.css'
import { folderIsTrusted, folderRegistry } from '../environment'
import { profileGreeting } from '../profile-contract'
import { changeCodeMode, decideChatApproval, retryChat, retryFailedTurn, selectChatReply, useChat } from '../chat-state'
import { modelEffort, selectableModels } from '../catalog'
import { ModelSelector } from '../components/ModelSelector'
import { ContextMeter } from '../components/Context'
import { ModeChip } from '../components/ModeChip'
import { ChatModeSelector } from '../components/ChatModeSelector'
import { CodeFoot } from '../components/CodeFoot'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CasLogo, DuetFace, Icon } from '../icons'
import { Composer } from '../components/Composer'
import { convMenu } from '../components/Shell'
import { Toggle, ago } from '../components/ui'
import { Markdown } from '../components/markdown/Markdown'
import { UserText } from '../components/UserText'
import { ExecutionStatus, ReasoningBlock } from '../components/ExecutionStatus'
import { ActivityLine } from '../components/ActivityLine'
import { activityLabel, hasIndicator, hostsActivity, timerAfter } from '../activity-line'
import { commandShown, PendingFile, StoppedCommand, ToolGroup, ToolLine } from '../components/ToolActivity'
import { activityItems, activityTail, currentTodo } from '../tool-activity'
import { joinReasoning } from '../timeline'
import { useTimeline } from '../components/open-state'
import { MessageAttachments } from '../components/Attachments'
import { ApprovalCard, DeniedOperation } from '../components/ApprovalCard'
import { chatPermissionMode, codePermissionMode, looksLikeChatImage, type ApprovalDecision } from '../chat-contract'
import { chatScope, createConv, getState, go, openMenu, openModal, send, sendPiMessage, set, stop, toast, setPref, togglePanel, updateConv, updateProject, useS } from '../store'
import type { Block, Conv, Kind } from '../types'
import { PIcon } from './Project'
export { Library } from './Library'

function Home({ kind, ph }: { kind: 'chat' | 'code' | 'duet'; ph: string }) {
  const [loc, setLoc] = useState<any>(() => kind === 'chat' ? { id: crypto.randomUUID() } : {})
  useEffect(() => {
    if (kind !== 'chat') return
    const defaultId = getState().prefs.chatDefaultFolderId
    if (!defaultId) return
    let active = true
    void folderRegistry(loc.id).then(items => {
      const folder = items.find(item => item.folderId === defaultId && folderIsTrusted(item.status))
      if (active && folder) setLoc((previous: any) => previous.folderId !== undefined || previous.folderIds !== undefined ? previous : { ...previous, folderId: folder.folderId, folderIds: [folder.folderId], folder: folder.path })
    }).catch(() => {})
    return () => { active = false }
  }, [kind, loc.id])
  const user = useS(s => s.prefs)
  const submit = (t: string, imgs?: string[]) => {
    if (kind === 'chat' || kind === 'code') {
      const model = loc.model ?? getState().defaults.model
      if (!selectableModels().some(entry => entry.id === model)) {
        toast('Seleccioná un modelo habilitado y disponible.')
        return false
      }
      return send(createConv(kind, { ...loc, runtime: 'pi', model }), t, imgs)
    }
    const id = createConv(kind, kind === 'duet' ? { folder: loc.folder ?? 'C:\\Users\\chris\\Documents', ...loc } : { ...loc }); setTimeout(() => send(id, t, imgs), 30) }
  return <div className="home"><div className="spacer" /><div className="col">
    <div className="greet"><CasLogo s={40} />{profileGreeting(user, kind)}</div>
    <Composer kind={kind} draftKey={'home-' + kind} home placeholder={ph} onSubmit={submit} local={loc} setLocal={p => {
      setLoc((previous: any) => ({ ...previous, ...p }))
    }}
      onAttachmentSubmit={kind === 'chat' || kind === 'code' ? (text, uploads, attachments, restore) => {
        const model = loc.model ?? getState().defaults.model
        const entry = selectableModels().find(candidate => candidate.id === model)
        if (!entry) {
          toast('Seleccioná un modelo habilitado y disponible.')
          return false
        }
        if (uploads.some(file => looksLikeChatImage(file.name, file.mimeType)) && !entry.input?.includes('image')) {
          toast('El modelo seleccionado no admite imágenes o no declara esa capacidad.')
          return false
        }
        const id = createConv(kind, { ...loc, runtime: 'pi', model })
        return sendPiMessage(getState().convs.find(c => c.id === id)!, text, uploads, attachments, restore)
      } : undefined} />
    {kind === 'code' && <div className="links"><button disabled><Icon n="github" s={16} />Conectar GitHub</button><button disabled><Icon n="play" s={14} />Continuar trabajo sin confirmar</button></div>}
    {kind === 'chat' && <div className="arts"><div className="hd"><span>Artefactos recientes</span><button onClick={() => go({ n: 'library' })}>Ver todo</button></div></div>}
  </div><div className="spacer b" /></div>
}
export const ChatHome = () => <Home kind="chat" ph="¿Cómo puedo ayudarte hoy?" />
export const CodeHome = () => <Home kind="code" ph="Describe una tarea o haz una pregunta" />
export const DuetHome = () => <Home kind="duet" ph="Describe una tarea o elige una carpeta" />

/** Copies what the user wrote, with its marks, not what the bubble shows. */
const copyOriginal = (text: string) => <div className="acts um-acts"><button className="ib" data-tip="Copiar" aria-label="Copiar mensaje"
  onClick={() => void navigator.clipboard?.writeText(text).then(() => toast('Copiado'), () => toast('No se pudo copiar.'))}><Icon n="copy" s={15} /></button></div>

function BlockView({ b, cid, mid, streaming, idx, decide }: { b: Block; cid: string; mid: string; streaming: boolean; idx: number; decide?: (accept: boolean) => void }) {
  const [open, setOpen] = useState(false)
  switch (b.t) {
    case 'text': return <Markdown text={b.text} streaming={streaming} />
    case 'thinking': return <div><button className="line" onClick={() => setOpen(!open)}>{b.done ? 'Razonamiento' : 'Pensando…'}<Icon n={open ? 'chevD' : 'chevR'} s={11} /></button>{open && <div className="lineb">{b.text}</div>}</div>
    case 'tool': return <div><button className="line" onClick={() => setOpen(!open)}>{b.status === 'run' ? <span className="spinner" /> : null}{b.status === 'run' ? 'Ejecutando ' : 'Usó '}{b.name}{b.arg && ` (${b.arg})`}<Icon n={open ? 'chevD' : 'chevR'} s={11} /></button>{open && b.out && <div className="lineb" style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }}>{b.out}</div>}</div>
    case 'todos': return <div className="todo">{b.items.map((i, k) => <div key={k} className={'td' + (i.done ? ' done' : '')}><span className={'bx' + (i.done ? ' on' : '')}>{i.done && <Icon n="check" s={11} />}</span><span>{i.text}</span></div>)}</div>
    case 'diff': return <button className="diffc" onClick={() => togglePanel('changes')}><Icon n="file" s={14} />{b.file}<span className="sp" /><span className="add">+{b.add}</span><span className="del">−{b.del}</span></button>
    case 'perm': return <div className="perm"><Icon n="lock" s={16} /><span className="sp">{b.state ? (b.state === 'allowed' ? 'Permitido' : 'Denegado') + ': ' : decide ? 'CAS quiere usar ' : 'Claude quiere usar '}<b>{b.tool}</b> <span className="gray" style={{ color: 'var(--muted)' }}>{b.arg}</span></span>
      {!b.state && <><button className="btn" onClick={() => decide ? decide(false) : patchPerm(cid, mid, idx, 'denied')}>Denegar</button><button className="btn dark" onClick={() => decide ? decide(true) : patchPerm(cid, mid, idx, 'allowed')}>Permitir</button></>}</div>
    case 'artifact': return <button className="artcard" onClick={() => togglePanel('browser')}><Icon n="file" s={18} /><span className="sp">{b.title}<br /><small style={{ color: 'var(--muted)' }}>Artefacto · clic para abrir</small></span><Icon n="chevR" s={14} /></button>
  }
}
function patchPerm(cid: string, mid: string, idx: number, state: 'allowed' | 'denied') {
  set(s => ({ convs: s.convs.map(c => c.id !== cid ? c : { ...c, msgs: c.msgs.map(m => m.id !== mid ? m : { ...m, blocks: m.blocks.map((b, i) => i === idx && b.t === 'perm' ? { ...b, state } : b) }) }) }))
}
export function ConvView({ id }: { id: string }) {
  const c = useS(s => s.convs.find(x => x.id === id)); const busyPrototype = useS(s => !!s.running[id]); const w = useS(s => s.prefs.width); const cw = w === 'Ancho' ? ' cw-wide' : w === 'Mediano' ? ' cw-mid' : ''; const scrollSend = useS(s => s.prefs.scrollSend)
  const live = c?.runtime === 'pi'
  const piChat = live || (c?.kind === 'chat' && !c.runtime && !c.projectId)
  const realCapable = piChat || c?.kind === 'code'
  const kind = c?.kind === 'code' ? 'code' : 'chat'
  const chat = useChat(live ? id : undefined, kind)
  // E5.1.4: what the transcript shows of the activity. Only the drawing depends on it.
  const timeline = useTimeline()
  const reduced = useS(s => s.prefs.motion === 'Reducido')
  const todoAppearance = useRef<{ session: string; appearance: TodoAppearance }>({ session: id, appearance: { items: new Map() } })
  if (todoAppearance.current.session !== id) todoAppearance.current = { session: id, appearance: { items: new Map() } }
  const busy = live ? !!chat.busy : busyPrototype
  const messages = live ? chat.messages.map((message, i) => ({
    id: id + '-pi-' + i, role: message.role, blocks: message.text ? [{ t: 'text' as const, text: message.text }] : [], images: undefined,
  })).concat(busy && chat.messages.at(-1)?.role !== 'assistant' ? [{ id: id + '-pi-' + chat.messages.length, role: 'assistant', blocks: [], images: undefined }] : [])
    : c?.msgs ?? []
  const sc = useRef<HTMLDivElement>(null); const nmsgs = messages.length
  const followStream = useRef(false)
  const previousStream = useRef<{ id: string; busy: boolean }>()
  useLayoutEffect(() => {
    const viewport = sc.current
    if (!live || !viewport) return
    const previous = previousStream.current
    if (previous?.id !== id) followStream.current = scrollSend
    if (busy && !previous?.busy && scrollSend) followStream.current = true
    // Follow the reader's last position, before new reasoning or text increased the height.
    if (followStream.current) viewport.scrollTop = viewport.scrollHeight
    previousStream.current = { id, busy }
  }, [live, id, busy, scrollSend, chat.messages, chat.execution?.phase])
  // A pending authorization must be fully visible above the composer, wherever the reader had scrolled to.
  const approvalToken = live ? chat.approval?.token : undefined
  useLayoutEffect(() => {
    const viewport = sc.current
    if (!approvalToken || !viewport) return
    followStream.current = true
    viewport.scrollTop = viewport.scrollHeight
  }, [approvalToken])
  useEffect(() => { if (!live && sc.current && scrollSend) sc.current.scrollTop = sc.current.scrollHeight }, [live, nmsgs, id, busy, scrollSend])
  useEffect(() => {
    if (live || !busy) return
    const timer = setInterval(() => {
      const viewport = sc.current
      if (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 140) viewport.scrollTop = viewport.scrollHeight
    }, 200)
    return () => clearInterval(timer)
  }, [live, busy])
  // Changing the mode (selector or chip) while the run waits re-decides the pending authorization.
  const sentMode = useRef<{ id: string; mode?: string }>(undefined)
  useEffect(() => {
    const mode = c?.kind === 'code' ? codePermissionMode(c.perm) : undefined, previous = sentMode.current
    sentMode.current = { id, mode }
    if (live && mode && previous?.id === id && previous.mode !== mode) changeCodeMode(id, mode)
  }, [id, live, c?.kind, c?.perm])
  // El composer flota sobre la zona de desplazamiento: se mide su alto para dejar ese espacio al final del contenido.
  useEffect(() => {
    const reply = document.querySelector<HTMLElement>('.main > .reply'); if (!reply) return
    const apply = () => reply.parentElement?.style.setProperty('--replyh', reply.offsetHeight + 'px')
    apply(); const observer = new ResizeObserver(apply); observer.observe(reply)
    return () => observer.disconnect()
  }, [id, !c])
  if (!c) return <div className="empty">Conversación no encontrada</div>
  const model = c.model ?? ''
  const locked = busy || !!chat.navigating
  const retry = (response: string) => {
    const entry = selectableModels().find(item => item.id === model)
    if (!entry) { toast('Seleccioná un modelo habilitado y disponible.'); return }
    retryChat(id, response, model, modelEffort(entry, c.effort, getState().prefs.modelEfforts?.[model]), chatScope(c), kind)
  }
  const retryTurn = () => {
    const entry = selectableModels().find(item => item.id === model)
    if (!entry) { toast('Seleccioná un modelo habilitado y disponible.'); return }
    retryFailedTurn(id, model, modelEffort(entry, c.effort, getState().prefs.modelEfforts?.[model]), chatScope(c), kind)
  }
  // The message of a turn that ended without an answer: Pi kept it, so it can be run again without sending it twice.
  const lastUser = chat.messages.length - 1 - [...chat.messages].reverse().findIndex(message => message.role === 'user')
  const failedUser = chat.messages[lastUser]?.id && !chat.messages.slice(lastUser + 1).some(message => message.role === 'assistant' && message.text) ? chat.messages[lastUser] : undefined
  const cardApproval = chat.approval?.tool === 'write' || chat.approval?.tool === 'edit' || chat.approval?.tool === 'powershell'
  const activity = live ? activityItems(chat.messages,
    chat.approval?.callId ? chat.approval.entry + ':' + chat.approval.callId : undefined, timeline, kind === 'code') : undefined
  // E5.1.4: a run in progress has its activity line; a stopped or failed one keeps its notice.
  const run = live ? chat.execution : undefined
  const activePhase = run && run.phase !== 'completed' && run.phase !== 'cancelled' && run.phase !== 'error' ? run.phase : undefined
  const runningTools = activePhase ? chat.live?.turns.flatMap(turn => turn.tools).filter(tool => tool.status === 'running' && tool.name !== 'todo') ?? [] : []
  const tail = activityTail(chat.messages, activity ?? [])
  const host = kind === 'code' && activePhase && !chat.approval && activePhase !== 'reasoning' && activePhase !== 'responding'
    && (!hostsActivity(runningTools) || tail.host?.kind === 'group' && tail.host.calls.some(call => runningTools.some(tool => tool.id === call.tool.id))) ? tail.host : undefined
  const lastTool = host?.kind === 'group' ? host.calls.at(-1)?.tool : undefined
  const labels = runningTools.length ? runningTools : chat.toolPreview ? [{ ...chat.toolPreview, status: 'running' as const }] : lastTool ? [{ ...lastTool, status: 'running' as const }] : []
  const indicator = run && activePhase && hasIndicator(kind, activePhase) ? { label: activityLabel(activePhase, labels, !!chat.approval, kind), phase: activePhase, clock: run,
    ...(kind === 'chat' ? { after: timerAfter('chat'), chevron: false } : {}) } : undefined
  const source = { session: id, outputs: chat.outputs, started: chat.started }
  const plan = kind === 'code' && (activePhase || run?.phase === 'error' || run?.phase === 'cancelled' || !!chat.runs?.length && chat.runs.at(-1)?.outcome !== 'completed' && !chat.navigating && !run) ? currentTodo(chat.messages) : undefined
  const planMessage = tail.anchor?.message ?? tail.last?.message ?? -1
  const planAt = tail.anchor?.index ?? (activity?.[planMessage]?.length ?? 0)
  if (!plan?.items.length && todoAppearance.current.appearance.born !== undefined) todoAppearance.current.appearance = { items: new Map() }
  const planCard = plan?.items.length ? <TodoList key="todo" state={plan} active={!!activePhase} reduced={reduced} appearance={todoAppearance.current.appearance} /> : null
  const shown = (block: NonNullable<(typeof chat.messages)[number]['blocks']>[number], streaming: boolean, openKey?: string, more?: { text: string; durationMs?: number; receiving?: boolean }[]) =>
    block.kind === 'denied' ? <DeniedOperation key={block.kind + block.index} tool={block.tool} path={block.path} description={block.description} interrupted={block.interrupted}
        {...(kind === 'code' && block.tool === 'powershell' && block.interrupted === 'unknown' && block.entry && block.callId ? {
          initiallyOpen: commandShown(block.entry, block.callId), detail: <StoppedCommand source={source} entry={block.entry} callId={block.callId} command={block.path} /> } : {})} />
      : block.kind === 'reasoning' ? <ReasoningBlock key={block.kind + block.index} openKey={openKey} {...(more?.length ? joinReasoning([block, ...more]) : { text: block.text, durationMs: block.durationMs })}
          receiving={streaming && (more?.length ? [block, ...more].some(part => part.receiving) : !!block.receiving) && chat.execution?.phase === 'reasoning'} />
      : block.kind === 'text' ? <Markdown key={block.kind + block.index} text={block.text} streaming={streaming} /> : null
  // A mode option of the card changes this session only; the selector below the composer reads it from the session.
  const answerApproval = (decision: ApprovalDecision) => void decideChatApproval(id, chat.approval!.token, decision, kind).then(ok => {
    if (!ok) toast('La aprobación ya no está vigente.')
    else if (decision.mode) updateConv(id, { perm: decision.mode })
  })
  return <>
    <div className={'scroll cv' + cw} ref={sc} onScroll={live ? event => {
      const viewport = event.currentTarget
      followStream.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 48
    } : undefined}><div className="convo">
      {messages.length === 0 && <div className="empty">Sesión vacía. Describe una tarea para empezar.</div>}
      {messages.map((m, mi) => {
        // E5.1.3: only Code shows its tool calls.
        const items = activity?.[mi]
        const response = live ? chat.messages[mi] : undefined
        const responseId = response?.id
        const alternatives = response?.alternatives ?? []
        const selected = responseId ? alternatives.indexOf(responseId) : -1
        const streaming = live && busy && !responseId && mi === messages.length - 1
        const assistantBlocks = response?.blocks?.filter(block => block.text || block.kind === 'denied') ?? []
        const notice = response?.blocks?.find(block => block.kind === 'notice')
        if (notice?.kind === 'notice') return <div key={m.id} className="wt-notice"><Markdown text={notice.notice} streaming={false} /></div>
        const onlyDenied = live && !!assistantBlocks.length && assistantBlocks.every(block => block.kind === 'denied')
        if (live && m.role === 'assistant' && (items ? !items.length : !assistantBlocks.length) && !(planCard && mi === planMessage)) return null
        return m.role === 'user' ? response?.attachments?.length ? <div key={m.id} className="um-group">
          <MessageAttachments attachments={response.attachments} />
          {response.text && <><div className="um"><UserText text={response.text} fold={timeline.fold} /></div>{copyOriginal(response.text)}</>}</div> : <div key={m.id} className="um-wrap"><div className="um">
          {m.images && <div className="um-imgs">{m.images.map((u, i) => <img key={i} src={u} alt="Imagen adjunta" />)}</div>}
          <UserText text={response ? response.text : (m.blocks[0] as any).text} fold={timeline.fold} /></div>{copyOriginal(response ? response.text : (m.blocks[0] as any).text)}</div> :
        <div key={m.id} className="am">
          {live ? items ? items.map((item, index) => <Fragment key={item.key}>{mi === planMessage && index === planAt && planCard}{item.kind === 'group' ? <ToolGroup source={item === host ? { ...source, activity: indicator } : source} calls={item.calls} />
              : item.kind === 'call' ? <ToolLine source={source} call={item.call} />
              : shown(item.block, streaming, id + ':' + mi + ':' + (chat.messages[mi - 1]?.text ?? '').slice(0, 40) + ':' + item.key, item.more)}</Fragment>)
            : assistantBlocks.map(block => shown(block, streaming))
            : m.blocks.map((b, i) => <BlockView key={i} b={b} cid={id} mid={m.id} streaming={false} idx={i} />)}
          {mi === planMessage && planAt === (items?.length ?? 0) && planCard}
          {!live && m.blocks.length === 0 && <span className="spinner" />}
          {(!live || m.blocks.length > 0) && !onlyDenied && !(busy && mi === messages.length - 1) && <div className="acts"><button className="ib" data-tip="Copiar" onClick={() => { navigator.clipboard?.writeText(m.blocks.filter(b => b.t === 'text').map((b: any) => b.text).join('\n')); toast('Copiado') }}><Icon n="copy" s={15} /></button><button className="ib" data-tip="Leer en voz alta" aria-disabled={piChat || undefined} onClick={piChat ? undefined : () => toast('Lectura simulada')}><Icon n="speaker" s={15} /></button><button className="ib" data-tip="Buena respuesta" aria-disabled={piChat || undefined} onClick={piChat ? undefined : () => toast('Gracias por tus comentarios')}><Icon n="thumbUp" s={15} /></button><button className="ib" data-tip="Mala respuesta" aria-disabled={piChat || undefined} onClick={piChat ? undefined : () => openModal({ k: 'feedback' })}><Icon n="thumbDown" s={15} /></button><button className="ib" data-tip="Reintentar" aria-label="Reintentar" aria-disabled={piChat ? !live || locked || !responseId || !alternatives.length || response?.retryable === false || undefined : undefined} onClick={piChat
            ? live && responseId && alternatives.length && response?.retryable !== false && !locked ? () => retry(responseId) : undefined : () => { const um = c.msgs[mi - 1]; if (um) { updateConv(id, { msgs: c.msgs.slice(0, mi - 1) }); setTimeout(() => send(id, (um.blocks[0] as any).text), 20) } }}><Icon n="retry" s={15} /></button>
            {responseId && selected >= 0 && alternatives.length > 1 && <>
              <button className="ib" data-tip="Respuesta anterior" aria-label="Respuesta anterior" disabled={locked || selected === 0 || response?.retryable === false}
                onClick={() => selectChatReply(id, responseId, alternatives[selected - 1], kind)}><Icon n="chevL" s={13} /></button>
              <span aria-label="Alternativa activa" aria-live="polite">{selected + 1}/{alternatives.length}</span>
              <button className="ib" data-tip="Respuesta siguiente" aria-label="Respuesta siguiente" disabled={locked || selected === alternatives.length - 1 || response?.retryable === false}
                onClick={() => selectChatReply(id, responseId, alternatives[selected + 1], kind)}><Icon n="chevR" s={13} /></button>
            </>}
          </div>}
        </div>})}
      {planCard && planMessage < 0 && <div className="am">{planCard}</div>}
      {live && chat.approval && kind === 'code' && (chat.approval.tool === 'write' || chat.approval.tool === 'edit') && <PendingFile key={'line-' + chat.approval.token} approval={chat.approval} />}
      {live && chat.approval && cardApproval && <ApprovalCard key={chat.approval.token} approval={chat.approval} decide={answerApproval} />}
      {live && chat.approval && !cardApproval && <BlockView b={{ t: 'perm', tool: chat.approval.tool, arg: chat.approval.requestedPath ? `${chat.approval.scope} · Archivo: ${chat.approval.requestedPath}` : chat.approval.requestedCommand ? `${chat.approval.scope} · Comando: ${chat.approval.requestedCommand}` : chat.approval.scope }} cid={id} mid='' idx={0} streaming={false} decide={accept => answerApproval({ accept })} />}
      {live && chat.error && <div className="empty" role="alert">{chat.error}</div>}
      {run && (run.phase === 'cancelled' || run.phase === 'error') && <ExecutionStatus {...run} retry={failedUser && !locked ? { blocked: failedUser.retryable === false, run: retryTurn } : undefined} />}
      {indicator && !host && <ActivityLine key={run!.startedAt} {...indicator} />}
    </div></div>
    <div className={'reply' + cw}>{c.archived && c.kind === 'code' ? <div className="archived-bar"><span>Esta sesión está archivada.</span><button className="btn" onClick={() => unarchiveConv(c.id)}>Desarchivar</button></div> : <Composer kind={c.kind} conv={c} draftKey={id} placeholder={c.kind === 'code' ? 'Escribe / para comandos' : 'Responder'} busy={busy} onSubmit={(t, imgs) => send(id, t, imgs)}
      onAttachmentSubmit={realCapable ? (text, uploads, attachments, restore) => sendPiMessage(c, text, uploads, attachments, restore) : undefined} />}
      <div className="foot">{c.kind === 'code' ? <span className="fl">{!live && <span>Simulado</span>}<CodeFoot c={c} busy={busy} /></span> : <span>{live ? 'CAS es una IA y puede cometer errores' : piChat ? 'Conversación anterior' : 'Respuestas simuladas'}</span>}<span className="r"><ModelSelector className="model-select" model={model} effort={c.effort} onChange={p => updateConv(id, p)} up />{c.kind === 'code' ? <><ModeChip mode={codePermissionMode(c.perm)} onClear={() => { updateConv(id, { perm: 'Automático' }); setPref('codePermission', 'Automático') }} /><ContextMeter cid={id} pending={live} /></> : piChat ? <ChatModeSelector mode={chatPermissionMode(c.perm)} onChange={perm => updateConv(id, { perm })} up /> : <span className="m" style={{ color: 'var(--muted)' }}>{c.perm === 'Manual' ? 'Manual' : c.perm ?? 'Automático'}</span>}</span></div></div></>
}

export function Projects() {
  const ps = useS(s => s.projects); const [q, setQ] = useState(''); const [sr, setSr] = useState(false); const [sort, setSort] = useState('Actividad')
  const list = ps.filter(p => !p.archived && p.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => sort === 'Nombre' ? a.name.localeCompare(b.name) : b.updated - a.updated)
  return <div className="scroll"><div className="page"><div className="phd"><h1>Proyectos</h1>
    {sr ? <input className="input" style={{ width: 200 }} autoFocus placeholder="Buscar proyectos" value={q} onChange={e => setQ(e.target.value)} onBlur={() => !q && setSr(false)} /> : <button className="ib" aria-label="Buscar" onClick={() => setSr(true)}><Icon n="search" s={16} /></button>}
    <button className="ib" aria-label="Ordenar" onClick={e => openMenu(e.currentTarget, ['Actividad', 'Nombre'].map(x => ({ label: x, checked: x === sort, onClick: () => setSort(x) })), 180)}><Icon n="sort" s={16} /></button>
    <button className="btn dark" onClick={() => openModal({ k: 'newProject' })}>Nuevo proyecto</button></div>
    {list.map(p => <div key={p.id} className="pcard" role="button" tabIndex={0} onClick={() => go({ n: 'project', id: p.id })} onKeyDown={e => e.key === 'Enter' && go({ n: 'project', id: p.id })}><PIcon p={p} s={38} /><div className="nm"><div>{p.name}</div><div>Actualizado {ago(p.updated)}</div></div>
      <div className="acts2"><button className="ib pinb" data-tip={p.pinned ? 'Desfijar' : 'Fijar'} onClick={e => { e.stopPropagation(); updateProject(p.id, { pinned: !p.pinned }) }}><Icon n={p.pinned ? 'pinFill' : 'pin'} s={14} /></button>
        <button className="ib" aria-label="Más" onClick={e => { e.stopPropagation(); openMenu(e.currentTarget, [{ label: 'Editar', onClick: () => openModal({ k: 'projectEdit', id: p.id }) }, { label: 'Eliminar', danger: true, onClick: () => openModal({ k: 'delete', id: p.id, what: 'project' }) }], 180) }}><Icon n="more" s={16} /></button></div></div>)}
    {list.length === 0 && <div className="empty">No hay proyectos</div>}</div></div>
}
export function Plugins() {
  const pl = useS(s => s.plugins); const [q, setQ] = useState(''); const [cat, setCat] = useState('Todos')
  const cats = ['Todos', ...Array.from(new Set(pl.map(p => p.cat)))]
  return <div className="scroll"><div className="page wide"><div className="phd"><h1>Plugins</h1></div>
    <input className="input" placeholder="Buscar plugins" value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 14 }} />
    <div className="tabs">{cats.map(t => <button key={t} className={t === cat ? 'on' : ''} onClick={() => setCat(t)}>{t}</button>)}</div>
    <div className="cards">{pl.filter(p => (cat === 'Todos' || p.cat === cat) && p.name.toLowerCase().includes(q.toLowerCase())).map(p => <div key={p.id} className="cardx"><div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><b className="sp">{p.name}</b><Toggle on={p.on} onChange={v => set(s => ({ plugins: s.plugins.map(x => x.id === p.id ? { ...x, on: v } : x) }))} /></div><span style={{ color: 'var(--muted)' }}>{p.desc}</span><span className="badge" style={{ width: 'fit-content', marginLeft: 0 }}>{p.cat}</span></div>)}</div></div></div>
}
export function Explore() {
  return <div className="scroll"><div className="page wide"><div className="phd"><h1>Explorar</h1></div><div className="cards">{['Redactar un correo difícil', 'Planificar un viaje', 'Aprender un tema nuevo', 'Depurar código', 'Resumir un documento', 'Preparar una entrevista'].map(t => <button key={t} className="cardx click" onClick={() => { set(s => ({ drafts: { ...s.drafts, 'home-chat': t } })); go({ n: 'home' }, 'chat') }}><b>{t}</b><span style={{ color: 'var(--muted)' }}>Prueba esta idea con Claude</span></button>)}</div></div></div>
}
export function Scheduled() {
  const sc = useS(s => s.scheduled)
  return <div className="scroll"><div className="page"><div className="phd"><h1>Programadas</h1><button className="btn dark" onClick={() => openModal({ k: 'newSchedule' })}>Nueva tarea</button></div>
    {sc.map(x => <div key={x.id} className="pcard"><span className="ico"><Icon n="clock" s={18} /></span><div className="nm"><div>{x.name}</div><div>{x.when}</div></div><Toggle on={x.on} onChange={v => set(s => ({ scheduled: s.scheduled.map(y => y.id === x.id ? { ...y, on: v } : y) }))} /><button className="ib" aria-label="Eliminar" onClick={() => set(s => ({ scheduled: s.scheduled.filter(y => y.id !== x.id) }))}><Icon n="trash" s={15} /></button></div>)}
    {!sc.length && <div className="empty">No hay tareas programadas</div>}</div></div>
}
