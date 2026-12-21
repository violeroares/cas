import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons'
import { matchRanges, searchSettings, type SearchGroup, type SearchOption } from '../settings-search'
import './settings-search.css'

/**
 * The real content of every section, mounted out of sight while something is searched, so a setting can be found where it is and the search
 * cannot go out of date with the settings. It only reports what matches; nothing of it is shown.
 */
export function SettingsSearchIndex({ query, sections, onGroups }: { query: string; sections: { name: string; content: ReactNode }[]; onGroups: (groups: SearchGroup[]) => void }) {
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = root.current!
    const run = () => onGroups(searchSettings(node, query))
    const observer = new MutationObserver(run)
    observer.observe(node, { childList: true, subtree: true, characterData: true })
    run()
    return () => observer.disconnect()
  }, [query])
  return <div ref={root} hidden aria-hidden="true">
    {sections.map(section => <section key={section.name} data-section={section.name}><div className="sres-body">{section.content}</div></section>)}
  </div>
}

/** Options shown under each category before «+N más». */
export const SHOWN_OPTIONS = 3
export type MenuRow = { kind: 'category'; section: string } | { kind: 'option'; section: string; option: SearchOption } | { kind: 'more'; section: string; count: number }
/** `expanded`: the categories whose «+N más» was pressed, which then show every setting found. */
export const menuRows = (groups: SearchGroup[], expanded: ReadonlySet<string> = new Set()): MenuRow[] => groups.flatMap((group): MenuRow[] => {
  const all = expanded.has(group.section)
  return [
    { kind: 'category', section: group.section },
    ...group.options.slice(0, all ? undefined : SHOWN_OPTIONS).map((option): MenuRow => ({ kind: 'option', section: group.section, option })),
    ...(!all && group.options.length > SHOWN_OPTIONS ? [{ kind: 'more', section: group.section, count: group.options.length - SHOWN_OPTIONS } as MenuRow] : []),
  ]
})
export const selectableRows = (groups: SearchGroup[], expanded?: ReadonlySet<string>) => menuRows(groups, expanded).filter((row): row is Exclude<MenuRow, { kind: 'more' }> => row.kind !== 'more')

function Marked({ text, query }: { text: string; query: string }) {
  const parts: ReactNode[] = []
  let at = 0
  for (const [start, end] of matchRanges(text, query)) { parts.push(text.slice(at, start), <mark key={start}>{text.slice(start, end)}</mark>); at = end }
  return <>{parts}{text.slice(at)}</>
}

/** The results of searching Configuración, in a menu under the search field: by category, with the settings found under each. */
export function SettingsSearchMenu({ anchor, query, groups, expanded, active, icons, onActive, onPick, onExpand }: {
  anchor: HTMLElement | null; query: string; groups: SearchGroup[]; expanded: ReadonlySet<string>; active: number; icons: Record<string, string>
  onActive: (index: number) => void; onPick: (section: string, option?: SearchOption) => void; onExpand: (section: string) => void
}) {
  const [box, setBox] = useState<{ left: number; top: number; width: number }>()
  useLayoutEffect(() => {
    if (!anchor) return
    const place = () => { const rect = anchor.getBoundingClientRect(); setBox({ left: rect.left, top: rect.bottom + 6, width: Math.round(rect.width * 1.5) }) }
    place()
    addEventListener('resize', place)
    return () => removeEventListener('resize', place)
  }, [anchor])
  if (!box) return null
  const rows = menuRows(groups, expanded)
  let position = -1
  return createPortal(<div className="sres-menu" role="listbox" aria-label="Resultados de la búsqueda" style={box} onMouseDown={event => event.preventDefault()}>
    {rows.length === 0 && <div className="sres-none">No hay configuraciones coincidentes</div>}
    {rows.map((row, key) => {
      if (row.kind === 'more') return <button key={key} type="button" className="sres-more" onClick={() => onExpand(row.section)}>+{row.count} más</button>
      const index = ++position
      const on = index === active
      return row.kind === 'category'
        ? <button key={key} type="button" role="option" aria-selected={on} className={'sres-row' + (on ? ' on' : '')} onMouseEnter={() => onActive(index)} onClick={() => onPick(row.section)}><Icon n={icons[row.section] ?? 'cog'} s={16} /><span className="sres-t"><Marked text={row.section} query={query} /></span></button>
        : <button key={key} type="button" role="option" aria-selected={on} className={'sres-row opt' + (on ? ' on' : '')} onMouseEnter={() => onActive(index)} onClick={() => onPick(row.section, row.option)}><span className="sres-t"><Marked text={row.option.label} query={query} /></span></button>
    })}
  </div>, document.body)
}
