import type { CodePermissionMode } from '../chat-contract'
import { Icon } from '../icons'
import './approval-card.css'

/** The permission mode of a Code session, next to the model selector. Automático, the usual one, has no label; the cross goes back to it. */
export function ModeChip({ mode, onClear }: { mode: CodePermissionMode; onClear: () => void }) {
  if (mode === 'Automático') return null
  return <span className={'mode-chip' + (mode === 'Manual' ? ' manual' : '')}>{mode === 'Plan' ? 'Planificación' : mode}
    <button aria-label="Volver a Automático" onClick={onClear}><Icon n="x" s={13} /></button></span>
}
