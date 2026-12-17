export type ProfileAvatarRequest = { action: 'pick' | 'remove' }
export type ProfileAvatarReply = { avatar: string | null } | { cancelled: true } | { error: string }
export type ProfileAvatarBridge = (request: ProfileAvatarRequest) => Promise<ProfileAvatarReply>

export function profileName(prefs: Record<string, unknown>): string {
  return [prefs.callMe, prefs.fullName].find(value => typeof value === 'string' && value.trim())?.toString().trim() ?? ''
}

export function profileInitials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => [...part][0].toLocaleUpperCase()).join('')
}

export function profileGreeting(prefs: Record<string, unknown>, mode: 'chat' | 'code' | 'duet', hour = new Date().getHours()): string {
  const name = prefs.greet === false ? '' : profileName(prefs)
  if (!name) return '¿En qué puedo ayudarte?'
  if (mode === 'code') return `¿Qué sigue, ${name}?`
  if (mode === 'duet') return `¿Sobre qué reflexionamos, ${name}?`
  return `${hour < 12 ? 'Buenos días' : hour < 20 ? 'Buenas tardes' : 'Buenas noches'}, ${name}`
}
