/** Configuración → búsqueda: text matching over what the settings really render, with no list of settings kept apart. */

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

/** The part of `label` that matches `query` (without accents or case), as positions in `label`, to show it highlighted. */
export function matchRange(label: string, query: string): [number, number] | undefined {
  const wanted = normalizeSearch(query)
  if (!wanted) return
  let plain = ''
  const origin: number[] = []
  for (let at = 0; at < label.length;) {
    const point = label.codePointAt(at)!, size = point > 0xffff ? 2 : 1
    const folded = label.slice(at, at + size).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s/g, ' ')
    for (const char of folded) { plain += char; origin.push(at) }
    at += size
  }
  const found = plain.indexOf(wanted)
  if (found < 0) return
  const last = found + wanted.length - 1
  return [origin[found], origin[last] + (label.codePointAt(origin[last])! > 0xffff ? 2 : 1)]
}

/** One thing to open in a section: a heading or a setting, by its position among the children of the section's content. */
export interface SearchOption { index: number; kind: 'heading' | 'item'; label: string }
export interface SearchGroup { section: string; options: SearchOption[] }

/** The children that make up a section: its settings and headings, whether or not they come wrapped in `.cs`. */
export function contentChildren(element: Element): Element[] {
  const only = element.children.length === 1 ? element.firstElementChild! : undefined
  return [...(only?.classList.contains('cs') ? only.children : element.children)]
}

function titleOf(item: Element) {
  const text = item.querySelector('.tx')
  if (text) {
    const copy = text.cloneNode(true) as Element
    copy.querySelectorAll('small').forEach(node => node.remove())
    const title = (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (title) return title
  }
  return (item.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
}

/**
 * What matches `query` inside `container`, whose children are `section[data-section]` (each with its own `.sres-body`): the sections whose name matches
 * or that hold a matching heading or setting (its title, description or the labels of its controls), with those headings and settings in order.
 */
export function searchSettings(container: Element, query: string): SearchGroup[] {
  const groups: SearchGroup[] = []
  for (const section of container.querySelectorAll(':scope > section[data-section]')) {
    const name = section.getAttribute('data-section') ?? ''
    const body = section.querySelector(':scope > .sres-body')
    if (!body) continue
    const options: SearchOption[] = []
    contentChildren(body).forEach((child, index) => {
      if (!matchesSearch(readableText(child), query)) return
      options.push({ index, kind: child.tagName === 'H3' ? 'heading' : 'item', label: child.tagName === 'H3' ? (child.textContent ?? '').trim() : titleOf(child) })
    })
    if (options.length || matchesSearch(name, query)) groups.push({ section: name, options })
  }
  return groups
}

export const FLASH = 'sres-flash'
export const FLASH_MS = 1800

/** In the section that is open: scrolls to the chosen heading or setting and marks it for a moment. Returns whether it was there. */
export function revealSetting(root: ParentNode, option?: Pick<SearchOption, 'index'>): boolean {
  const content = root.querySelector('.scont')
  if (!content) return false
  if (!option) { content.scrollTo?.({ top: 0 }); return true }
  const target = contentChildren(content)[option.index]
  if (!target) return false
  target.scrollIntoView({ block: 'center', behavior: 'smooth' })
  target.classList.add(FLASH)
  setTimeout(() => target.classList.remove(FLASH), FLASH_MS)
  return true
}
