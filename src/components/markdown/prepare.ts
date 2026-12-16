import remend from 'remend'

// Prepara el texto de una respuesta antes de pasarlo al parser.
// - Normaliza las fórmulas escritas como \( … \) y \[ … \] a la sintaxis $$ de remark-math.
// - Durante el streaming, completa marcas que todavía no se cerraron (negritas, código, enlaces, $$…)
//   con remend, para que el texto parcial se vea con su formato final y no con asteriscos sueltos.
// No toca el contenido de bloques ni spans de código.

const FENCE = /^ {0,3}(`{3,}|~{3,})/

function mathOutsideCode(line: string) {
  return line.split(/(`+[^`]*`+)/g).map((part, i) => i % 2 ? part : part
    .replace(/\\\[(.+?)\\\]/g, (_, f: string) => `$$${f}$$`)
    .replace(/\\\((.+?)\\\)/g, (_, f: string) => `$$${f}$$`)).join('')
}

export function normalizeMath(src: string) {
  const out: string[] = []
  let fence: string | null = null
  for (const line of src.split('\n')) {
    const m = line.match(FENCE)
    if (fence) { out.push(line); if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = null; continue }
    if (m) { fence = m[1]; out.push(line); continue }
    const t = line.trim()
    if (t === '\\[' || t === '\\]') { out.push('$$'); continue }
    const display = t.match(/^\\\[(.+)\\\]$/)
    if (display) { out.push('$$', display[1].trim(), '$$'); continue }
    out.push(mathOutsideCode(line))
  }
  return out.join('\n')
}

export function prepareMarkdown(src: string, streaming: boolean) {
  const text = normalizeMath(src)
  return streaming ? remend(text, { inlineKatex: false }) : text
}
