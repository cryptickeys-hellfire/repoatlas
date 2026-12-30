export type RepositoryLink = { owner: string; repo: string; /** Branch and folder from a /tree/ link, still joined because branch names can hold slashes. */ tree: string[] }

/** Reads a pasted link, a git address, or owner/name. */
export function parseRepository(text: string): RepositoryLink | undefined {
  const path = text.trim().replace(/^git@github\.com:/i, '').replace(/^(git\+)?(https?|ssh|git):\/\/(git@)?/i, '').replace(/^(www\.)?github\.com\//i, '').replace(/[?#].*$/, '')
  const [owner, name, kind, ...rest] = path.split('/').filter(Boolean)
  const repo = name?.replace(/\.git$/i, '')
  if (!owner || !repo || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(owner) || !/^[\w.-]+$/.test(repo) || /^\.+$/.test(repo)) return undefined
  // Anything else after the name is a page such as /issues, which still means the whole repository.
  const decode = (part: string) => { try { return decodeURIComponent(part) } catch { return part } }
  return { owner, repo, tree: kind === 'tree' ? rest.map(decode) : kind === 'blob' ? rest.slice(0, 1).map(decode) : [] }
}
