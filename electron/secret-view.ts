/**
 * Whether what is about to be shown or kept holds part of a known credential of several lines. Redaction matches a
 * credential whole, and a diff, a partial change or other line endings break it apart; what cannot be redacted with
 * certainty is not shown at all. Credentials of one line stay with the ordinary redaction.
 */
const BREAK = '\0'
const lineBreak = /\r\n|\r|\n/
const letters = (value: string) => value.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** A side of a change as the lines it shows, in order; BREAK where lines were left out. */
export const textSides = (text: string): string[][] => [text.split(lineBreak)]

/** Pi's display diff: `+12 text`, `-12 text`, ` 12 text`, `    ...`. */
export function diffSides(diff: string): string[][] {
  const before: string[] = [], after: string[] = []
  for (const line of diff.split('\n')) {
    // Only "\n" ends a line of the diff: what it holds may still have a lone CR or U+2028.
    const found = /^([+\- ])\s*\d+ ([\s\S]*)$/.exec(line)
    if (!found) { before.push(BREAK); after.push(BREAK); continue }
    const held = found[2]!.split(lineBreak)
    if (found[1] !== '+') before.push(...held)
    if (found[1] !== '-') after.push(...held)
  }
  return [before, after]
}

/** The unified patch Pi also keeps in its details. */
export function patchSides(patch: string): string[][] {
  const before: string[] = [], after: string[] = []
  let inHunk = false
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) { inHunk = true; before.push(BREAK); after.push(BREAK); continue }
    if (!inHunk || !/^[+\- ]/.test(line)) continue
    if (line[0] !== '+') before.push(line.slice(1))
    if (line[0] !== '-') after.push(line.slice(1))
  }
  return [before, after]
}

/**
 * A shown line gives a credential away when it holds one of its lines (8 characters or more), is one of them (4 letters or
 * digits or more), or when two shown lines follow one another as two of its lines do, however short they are.
 */
export function exposesSecret(sides: readonly (readonly string[])[], secrets: readonly string[]) {
  const credentials = secrets.filter(secret => lineBreak.test(secret)).map(secret => secret.split(lineBreak).map(line => line.trim()).filter(Boolean))
  if (!credentials.length) return false
  return sides.some(side => {
    const shown = side.map(line => line.trim()).filter(Boolean)
    return credentials.some(lines => shown.some((line, at) => lines.some((part, k) => {
      if (part.length >= 8 && line.includes(part) || line === part && letters(part) >= 4) return true
      const next = lines[k + 1], following = shown[at + 1]
      return !!next && following !== undefined && line.endsWith(part) && following.startsWith(next) && letters(part + next) >= 2
    })))
  })
}

/**
 * What decides, when a write or an edit runs, that neither its view nor its copy will be rebuilt: any known credential in
 * what they would hold. It is recorded with the result, so it does not depend on the credentials known later.
 */
export function holdsSecret(sides: readonly (readonly string[])[], secrets: readonly string[]) {
  const single = secrets.filter(secret => secret && !lineBreak.test(secret))
  return sides.some(side => side.some(line => single.some(secret => line.includes(secret)))) || exposesSecret(sides, secrets)
}
