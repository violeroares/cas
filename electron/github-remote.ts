/**
 * The GitHub repository page for a repository's remotes, or null. Only github.com remotes in the usual forms are accepted (https, ssh://, scp-like), and
 * the result is always rebuilt as `https://github.com/<owner>/<repo>`: credentials, ports, paths beyond the repository and any other host are dropped,
 * so the renderer can never be handed an arbitrary URL. `origin` wins over other remotes.
 */
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9_])?$/
export function githubPage(remotes: Array<{ name: string; url: string }>): string | null {
  const ordered = [...remotes].sort((a, b) => Number(b.name === 'origin') - Number(a.name === 'origin'))
  for (const { url } of ordered) {
    const text = url.trim()
    const match = /^https:\/\/(?:[^/@\s]+@)?github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(text)
      ?? /^ssh:\/\/git@github\.com(?::22)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(text)
      ?? /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(text)
    if (match && NAME.test(match[1]!) && NAME.test(match[2]!) && match[2] !== '.' && match[2] !== '..') return `https://github.com/${match[1]}/${match[2]}`
  }
  return null
}
