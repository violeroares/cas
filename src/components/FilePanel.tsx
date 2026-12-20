import type { DiffRow } from '../chat-contract'
import { Icon } from '../icons'
import { toast } from '../store'
import { markRows } from '../word-diff'
import './approval-card.css'

/** The lines of a change, in the authorization card and in the activity panel. */
export function DiffView({ rows, numbers, truncated, omitted }: { rows: readonly DiffRow[]; numbers: boolean; truncated?: boolean; omitted?: boolean }) {
  if (omitted) return <div className="apc-desc">Vista previa omitida por seguridad</div>
  return <div className={numbers ? 'apc-diff' : 'apc-diff apc-bare'}>{markRows(rows).map((row, i) => <div key={i} className={'apc-row apc-' + row.type}>
    {numbers && <span className="apc-n">{row.line ?? ''}</span>}<span className="apc-t">{row.parts ? row.parts.map((part, j) => part.mark ? <mark key={j}>{part.text}</mark> : part.text) : row.text}</span></div>)}
    {truncated && <div className="apc-row apc-gap">{numbers && <span className="apc-n" />}<span className="apc-t">La vista previa está recortada.</span></div>}</div>
}

const absolute = (path: string) => /^([a-z]:)?[\\/]/i.test(path)
/** A long path over several lines, broken only after a separator. */
function wrapPath(path: string, width = 60) {
  return (path.match(/[^\\/]*[\\/]|[^\\/]+$/g) ?? [path]).reduce<string[]>((all, part) => {
    const last = all.at(-1)
    if (last !== undefined && last.length + part.length <= width) all[all.length - 1] = last + part
    else all.push(part)
    return all
  }, []).join('\n')
}

export interface FilePanelProps { path: string; rows: readonly DiffRow[]; truncated?: boolean; omitted?: boolean; numbers: boolean; copy?: string; copyCut?: boolean }

/** E5.1.3: what an operation writes, under its activity line. The copy button shows while the pointer is over the panel. */
export function FilePanel({ path, rows, truncated, omitted, numbers, copy, copyCut }: FilePanelProps) {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  return <div className="fp">
    <div className="fp-head"><span className="fp-name" {...(absolute(path) ? { 'data-tip': wrapPath(path), 'data-tipl': true } : {})}>{name}</span></div>
    {copy !== undefined && <button className="ib fp-copy" data-tip="Copiar" data-tipr="" aria-label="Copiar contenido" onClick={() => {
      navigator.clipboard?.writeText(copy)
      toast(copyCut ? 'Copiado: contenido recortado a 1.000.000 de caracteres' : 'Copiado')
    }}><Icon n="copy" s={15} /></button>}
    {(rows.length > 0 || omitted) && <DiffView rows={rows} numbers={numbers} truncated={truncated} omitted={omitted} />}
  </div>
}
