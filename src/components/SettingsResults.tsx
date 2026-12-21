import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { filterSettings, type SearchResult } from '../settings-search'
import './settings-search.css'

/**
 * The result of searching Configuración: the real content of every section, mounted together and filtered by what it renders, so a setting can be found
 * and used where it is and the search cannot go out of date with the settings.
 */
export function SettingsResults({ query, sections, onFound, onOpen }: {
  query: string; sections: { name: string; content: ReactNode }[]; onFound: (result: SearchResult) => void; onOpen: (name: string) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [total, setTotal] = useState<number>()
  useLayoutEffect(() => {
    const node = root.current!
    const observer = new MutationObserver(() => run())
    const watch = () => observer.observe(node, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] })
    // Filtering itself changes classes: it stops watching while it works, so it never answers to its own changes.
    const run = () => {
      observer.disconnect()
      const result = filterSettings(node, query)
      watch()
      setTotal(result.total); onFound(result)
    }
    run()
    return () => observer.disconnect()
  }, [query])
  return <div ref={root} className="sres">
    {sections.map(section => <section key={section.name} data-section={section.name}>
      <button type="button" className="sres-cat" onClick={() => onOpen(section.name)}>{section.name}</button>
      <div className="sres-body">{section.content}</div>
    </section>)}
    {total === 0 && <div className="empty">No se encontraron configuraciones</div>}
  </div>
}
