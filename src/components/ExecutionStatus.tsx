import { useEffect, useState } from 'react'
import { reasoningStartsOpen } from '../timeline'
import { useOpen, useTimeline } from './open-state'
import type { ActiveExecutionPhase, ExecutionOutcome } from '../chat-contract'
import { Icon } from '../icons'
import { Markdown } from './markdown/Markdown'
import './execution-status.css'

const labels: Record<ActiveExecutionPhase | ExecutionOutcome, string> = {
  preparing: 'Preparando worktree',
  initializing: 'Inicializando',
  connecting: 'Conectando',
  waiting: 'Esperando resultados',
  authorization: 'Esperando autorización',
  reasoning: 'Razonando',
  responding: 'Generando respuesta',
  tools: 'Ejecutando herramientas',
  completed: 'Completado',
  cancelled: 'Respuesta detenida.',
  error: 'Error de ejecución',
}

/** `retry`: the turn ended without an answer and its message is kept. `blocked`: it did something that cannot be undone, so it is not repeated. */
export function ExecutionStatus({ phase, startedAt, finishedAt, retry }: {
  phase: ActiveExecutionPhase | ExecutionOutcome
  startedAt: number
  finishedAt?: number
  retry?: { blocked: boolean; run: () => void }
}) {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (finishedAt !== undefined) return
    const refresh = () => setNow(performance.now())
    refresh()
    const timer = window.setInterval(refresh, 250)
    return () => window.clearInterval(timer)
  }, [startedAt, finishedAt])
  const seconds = Math.floor(Math.max(0, (finishedAt ?? now) - startedAt) / 1000)
  const duration = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  return <div className="exec-status" data-phase={phase}>
    <span className="exec-mark" data-active={finishedAt === undefined} aria-hidden />
    <span role="status">{labels[phase]}</span>
    <time dateTime={'PT' + seconds + 'S'} aria-label={seconds + ' segundos transcurridos'}>{duration}</time>
    {retry && <button type="button" className="ib" aria-label="Reintentar" aria-disabled={retry.blocked || undefined}
      data-tip={retry.blocked ? 'Hubo cambios: continuá con un mensaje nuevo' : 'Reintentar'} onClick={retry.blocked ? undefined : retry.run}><Icon n="retry" s={14} /></button>}
  </div>
}

/** `openKey` keeps the block as the user left it; whether it starts open is up to the Cronología setting. */
export function ReasoningBlock({ text, receiving, durationMs, openKey }: { text: string; receiving: boolean; durationMs?: number; openKey?: string }) {
  const [open, toggle] = useOpen(openKey, reasoningStartsOpen(useTimeline()))
  const seconds = durationMs === undefined ? undefined : durationMs / 1000
  const duration = seconds === undefined ? undefined : new Intl.NumberFormat('es', {
    style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1,
  }).format(seconds)
  return <div className="exec-reasoning">
    <button type="button" className="exec-reasoning-toggle" aria-expanded={open} onClick={toggle}>
      <svg className="exec-bulb" data-receiving={receiving} width="15" height="15" viewBox="0 0 16 16"
        fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true">
        <path d="M6 11v-.7c0-.7-.4-1.1-.9-1.6A4 4 0 1 1 11 8.7c-.6.5-1 1-1 1.6v.7M6 11h4m-3 2h2" />
      </svg>
      Razonamiento
      {seconds !== undefined && <time className="exec-reasoning-duration" dateTime={`PT${seconds}S`}>{duration}</time>}
      <Icon n={open ? 'chevD' : 'chevR'} s={11} />
    </button>
    {open && <div className="exec-reasoning-text"><Markdown text={text} streaming={receiving} /></div>}
  </div>
}
