/** Configuración → búsqueda: text matching and filtering over what the settings really render, with no list of settings kept apart. */

/** Lower case with no accents, so «configuracion» finds «Configuración». */
export const normalizeSearch = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
export const matchesSearch = (text: string, query: string) => { const wanted = normalizeSearch(query); return !!wanted && normalizeSearch(text).includes(wanted) }

/** What a person can read or hear on an element: its text and the labels of its controls (a selector shows its option, a toggle only has its label). */
export function readableText(element: Element) {
  const parts = [element.textContent ?? '']
  for (const node of [element, ...element.querySelectorAll('[aria-label],[title],[placeholder]')]) {
    for (const name of ['aria-label', 'title', 'placeholder']) { const value = node.getAttribute(name); if (value) parts.push(value) }
  }
  return parts.join(' ')
}

export const HIDDEN = 'sres-hide'
export interface SearchResult { total: number; sections: string[] }

/**
 * Shows only what matches `query` inside `container`, whose children are `section[data-section]` (each with its own `.sres-body`). A heading that matches
 * shows the whole group under it; a section whose name matches shows all of it. Returns how many settings are shown and in which sections.
 */
export function filterSettings(container: HTMLElement, query: string): SearchResult {
  const result: SearchResult = { total: 0, sections: [] }
  for (const section of container.querySelectorAll<HTMLElement>(':scope > section[data-section]')) {
    const name = section.dataset.section ?? ''
    const body = section.querySelector<HTMLElement>(':scope > .sres-body')!
    const wrapper = body.children.length === 1 && body.firstElementChild!.classList.contains('cs') ? body.firstElementChild as HTMLElement : body
    const whole = matchesSearch(name, query)
    let shown = 0
    let group: { heading?: Element; items: Element[] } = { items: [] }
    const flush = () => {
      const headingMatches = !!group.heading && matchesSearch(readableText(group.heading), query)
      let any = false
      for (const item of group.items) {
        const visible = whole || headingMatches || matchesSearch(readableText(item), query)
        item.classList.toggle(HIDDEN, !visible)
        if (visible) { any = true; shown++ }
      }
      if (group.heading) {
        const visible = whole || headingMatches || any
        group.heading.classList.toggle(HIDDEN, !visible)
        if (visible && !any && !whole) shown++
      }
    }
    for (const child of wrapper.children) {
      if (child.tagName === 'H3') { flush(); group = { heading: child, items: [] } } else group.items.push(child)
    }
    flush()
    section.classList.toggle(HIDDEN, !shown)
    if (shown) { result.sections.push(name); result.total += shown }
  }
  return result
}
