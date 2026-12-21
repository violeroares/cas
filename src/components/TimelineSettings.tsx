import { Icon } from '../icons'
import { setPref } from '../store'
import { TIMELINE_LEVELS, TIMELINE_ROWS, applyLevel, timelineLevel, withRow, type TimelineCategory } from '../timeline'
import { useTimeline } from './open-state'
import { Toggle } from './ui'
import './timeline-settings.css'

const Row = ({ title, description, children }: { title: string; description: string; children: React.ReactNode }) =>
  <div className="setrow"><div className="tx">{title}<small>{description}</small></div>{children}</div>

/** Configuración → General → Cronología (E5.1.4). Only what the transcript draws; nothing it records changes. */
export function TimelineSettings() {
  const timeline = useTimeline()
  const level = timelineLevel(timeline)
  const caption = level < 0 ? { name: 'Personalizado', text: 'Combinación propia de los ajustes avanzados.' } : { name: TIMELINE_LEVELS[level]!.name, text: TIMELINE_LEVELS[level]!.caption }
  const save = (next: typeof timeline) => setPref('timeline', next)
  const dash = <i className="tl-dash" />
  return <>
    <h3 className="sec2">Cronología</h3>
    <div className="tx" style={{ padding: '4px 0 0' }}>Detalle de la cronología<small style={{ display: 'block', color: 'var(--muted)', fontSize: 13, marginTop: 2 }}>Elige cuánta actividad aparece en la cronología. Los mensajes permanecen visibles.</small></div>
    <div className="tl-sl" role="radiogroup" aria-label="Detalle de la cronología" style={{ '--tl-fill': level < 0 ? 0 : level / 4 } as React.CSSProperties}>
      {TIMELINE_LEVELS.map((entry, i) => <button key={entry.name} type="button" role="radio" aria-checked={i === level} aria-label={entry.name} data-tip={entry.name}
        className={'tl-dot' + (i === level ? ' tl-cur' : i < level ? ' tl-past' : '')} onClick={() => save(applyLevel(timeline, i))}><i /></button>)}
    </div>
    <div className="tl-cap"><b>{caption.name}:</b> <span style={{ color: 'var(--muted)' }}>{caption.text}</span></div>
    <div className="tl-hd">
      <button type="button" className="tl-adv-t" aria-expanded={timeline.adv} onClick={() => save({ ...timeline, adv: !timeline.adv })}>Avanzado <Icon n={timeline.adv ? 'chevD' : 'chevR'} s={11} /></button>
      <span style={{ flex: 1 }} /><span className="tl-c">Grupo</span><span className="tl-c">Colapso</span>
    </div>
    {timeline.adv && <div className="tl-adv">
      {TIMELINE_ROWS.map(({ key, name, fold }) => {
        const row = timeline.rows[key], fixed = key === 'comments'
        const set = (change: Partial<typeof row>) => save(withRow(timeline, key as TimelineCategory, change))
        return <div key={key} className={'tl-row' + (row.v ? '' : ' off')}>
          <button type="button" className="tl-eye" disabled={fixed} aria-pressed={fixed ? undefined : row.v}
            aria-label={fixed ? 'Comentarios: el texto del asistente siempre es visible' : (row.v ? 'Ocultar ' : 'Mostrar ') + name} onClick={() => set({ v: !row.v })}><Icon n={row.v ? 'eye' : 'eyeOff'} s={16} /></button>
          <span className="tl-n">{name}</span>
          <span className="tl-c">{fixed ? null : row.v ? <Toggle on={row.g} label={'Agrupar ' + name} onChange={g => set({ g })} /> : dash}</span>
          <span className="tl-c">{!fold ? null : row.v ? <Toggle on={row.c} label={'Contraer ' + name} onChange={c => set({ c })} /> : dash}</span>
        </div>
      })}
    </div>}
    <div className="tl-after">
      <Row title="Plegar mensajes largos" description="Contrae tus mensajes largos tras un botón «Mostrar más».">
        <Toggle on={timeline.fold} label="Plegar mensajes largos" onChange={fold => save({ ...timeline, fold })} />
      </Row>
      <Row title="Ajustar bloques de código al ancho" description="Divide las líneas largas de los bloques de código en lugar de desplazarlas horizontalmente.">
        <Toggle on={timeline.wrap} label="Ajustar bloques de código al ancho" onChange={wrap => save({ ...timeline, wrap })} />
      </Row>
    </div>
  </>
}
