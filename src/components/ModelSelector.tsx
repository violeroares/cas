import { catalogModel, modelLabel, providerLabel, selectableModels, useCatalog } from '../catalog'
import type { CatalogModel } from '../catalog-contract'
import { Icon } from '../icons'
import { getState, openMenu, openModal, setPref, toast, useS } from '../store'
import type { MenuItem } from '../types'

interface Selection { model: string; effort: string }

const labels: Record<string, string> = {
  off: 'Desactivado', on: 'Activado', minimal: 'Mínimo', low: 'Bajo', medium: 'Medio',
  high: 'Alto', xhigh: 'Extra', max: 'Máx',
}

function configurableLevels(model?: CatalogModel) {
  return model && model.reasoning !== false && model.levels.length > 1 ? model.levels : []
}

export function effortCapability(model?: CatalogModel) {
  if (configurableLevels(model).length) return 'Configurable'
  if (model?.reasoning === false || model?.levels.length) return 'No configurable'
  return 'Desconocido para este protocolo'
}

function preferredEffort(levels: string[], ...preferences: (string | undefined)[]) {
  return preferences.find(level => level !== undefined && levels.includes(level)) ?? levels[0] ?? ''
}

export function ModelSelector({ model, effort = '', onChange, className, up = false }: {
  model: string; effort?: string; onChange: (selection: Selection) => void; className?: string; up?: boolean
}) {
  useCatalog()
  const remembered = useS(s => s.prefs.modelEfforts as Record<string, string> | undefined)
  const entry = catalogModel(model)
  const levels = configurableLevels(entry)
  const selected = preferredEffort(levels, effort, remembered?.[model], entry?.defaultEffort)

  const menu = (): MenuItem[] => {
    const models = selectableModels()
    const available = models.some(item => item.id === model)
    const items: MenuItem[] = models.map(item => ({
      label: item.name, sub: providerLabel(item.provider), find: true, checked: item.id === model,
      onClick: () => {
        const live = selectableModels().find(candidate => candidate.id === item.id)
        if (!live) { toast('El modelo ya no está disponible.'); return }
        const prior = getState().prefs.modelEfforts
        if (live.id !== model && levels.includes(effort) && !prior?.[model]) {
          setPref('modelEfforts', { ...prior, [model]: effort })
        }
        const next = preferredEffort(configurableLevels(live), live.id === model ? selected : undefined, prior?.[live.id], live.defaultEffort)
        onChange({ model: live.id, effort: next })
      },
    }))
    if (models.length > 8) items.unshift({ search: true, label: 'Buscar modelo' })
    if (!models.length) items.push({ label: 'Configurar proveedores', onClick: () => openModal({ k: 'settings', s: 'Proveedores' }) })
    if (available && levels.length) {
      items.push({ sep: true }, {
        label: 'Esfuerzo', trail: labels[selected] ?? selected,
        items: levels.map(level => ({
          label: labels[level] ?? level, checked: level === selected,
          onClick: () => {
            const live = selectableModels().find(candidate => candidate.id === model)
            if (!configurableLevels(live).includes(level)) { toast('El nivel ya no está disponible.'); return }
            setPref('modelEfforts', { ...getState().prefs.modelEfforts, [model]: level })
            onChange({ model, effort: level })
          },
        })),
      })
    } else if (available && effortCapability(entry) === 'Desconocido para este protocolo') {
      items.push({ note: 'Esfuerzo sin confirmar para este protocolo.' })
    }
    return items
  }

  return <button type="button" className={className} aria-haspopup="true"
    title={entry && !levels.length ? 'Esfuerzo: ' + effortCapability(entry) : undefined}
    onClick={event => openMenu(event.currentTarget, menu(), 330, up)}>
    <span>{modelLabel(model)}</span>{selected && <span className="m">{labels[selected] ?? selected}</span>}
    <Icon n="chevD" s={13} />
  </button>
}
