import { Icon } from '../icons'
import { profileInitials, profileName, type ProfileAvatarBridge, type ProfileAvatarRequest } from '../profile-contract'
import { openMenu, set, toast, useS } from '../store'
import { useState } from 'react'

export function ProfileAvatar({ large = false, editable = false }: { large?: boolean; editable?: boolean }) {
  const prefs = useS(state => state.prefs)
  const avatar = useS(state => state.profileAvatar)
  const [busy, setBusy] = useState(false)
  const name = profileName(prefs)
  const style = large ? { width: 46, height: 46, fontSize: 14 } : undefined
  const content = avatar ? <img src={avatar} alt="" style={{ width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' }} /> : name ? profileInitials(name) : <Icon n="user" s={large ? 24 : 14} />
  const run = async (action: ProfileAvatarRequest['action']) => {
    const desktop = (window as Window & { desktop?: { profileAvatar?: ProfileAvatarBridge } }).desktop
    if (busy || !desktop?.profileAvatar) return
    setBusy(true)
    try {
      const result = await desktop.profileAvatar({ action })
      if ('avatar' in result) set({ profileAvatar: result.avatar })
      else if ('error' in result) toast(result.error)
    } catch { toast('No se pudo actualizar la foto de perfil.') }
    finally { setBusy(false) }
  }
  if (!editable) return <span className="av" style={style} aria-hidden="true">{content}</span>
  return <button type="button" className="av" style={style} disabled={busy} aria-label="Editar foto de perfil" title="Editar foto de perfil" onClick={event => {
    if (!avatar) void run('pick')
    else openMenu(event.currentTarget, [{ label: 'Cambiar foto', icon: 'pen', onClick: () => void run('pick') }, { label: 'Quitar foto', icon: 'trash', onClick: () => void run('remove') }], 180)
  }}>{content}</button>
}
