import type { ChatPermissionMode } from '../chat-contract'
import { openMenu, useS } from '../store'
import { useRef } from 'react'

const MODES: Array<{ id: ChatPermissionMode; d: string }> = [
  { id: 'Manual', d: 'CAS pregunta antes de usar nuevas herramientas o abrir sitios nuevos.' },
  { id: 'Automático', d: 'CAS funciona de forma autónoma y hace una pausa para preguntar si algo parece inseguro.' },
]

/** The permission mode of a Chat, next to the model selector: on the home composer and inside a conversation. */
export function ChatModeSelector({ mode, onChange, up }: { mode: ChatPermissionMode; onChange: (mode: ChatPermissionMode) => void; up?: boolean }) {
  const button = useRef<HTMLButtonElement>(null)
  const open = useS(s => !!button.current && s.menu?.anchor === button.current)
  return <button ref={button} className={'sel plain' + (open ? ' open' : '')} aria-haspopup="menu" aria-expanded={open}
    onClick={event => openMenu(event.currentTarget, [{ header: 'Modo de permisos' }, ...MODES.map(item => ({ label: item.id, sub: item.d, checked: item.id === mode, onClick: () => onChange(item.id) }))], 300, up)}>{mode}</button>
}
