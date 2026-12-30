import type { RepoModel } from './analyzer'

/** Negative hops import the selected file; positive hops are imported by it. */
export type GraphNode = { path: string; hop: number }
export type GraphEdge = { from: string; to: string }
export type Neighbourhood = { nodes: GraphNode[]; edges: GraphEdge[]; hiddenCount: number }

export const fileName = (path: string) => path.split('/').pop() ?? path
export const folderName = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/'))) || '/'
export const plural = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`

export function neighbourhood(repo: RepoModel, selected: string, limits: number[]): Neighbourhood {
  const outgoing = new Map<string, string[]>()
  const incoming = new Map<string, string[]>()
  const push = (map: Map<string, string[]>, key: string, value: string) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]) }
  for (const edge of repo.edges) { push(outgoing, edge.from, edge.to); push(incoming, edge.to, edge.from) }

  const nodes: GraphNode[] = [{ path: selected, hop: 0 }]
  const seen = new Set([selected])
  let hiddenCount = 0
  const frontier = { 1: [selected], [-1]: [selected] } as Record<number, string[]>
  // Both directions advance together, so a file in an import cycle lands on its nearest side.
  limits.forEach((limit, index) => {
    for (const side of [1, -1]) {
      const adjacency = side === 1 ? outgoing : incoming
      const found: string[] = []
      for (const path of frontier[side]) for (const next of adjacency.get(path) ?? []) if (!seen.has(next)) { seen.add(next); found.push(next) }
      const shown = found.slice(0, limit)
      hiddenCount += found.length - shown.length
      shown.forEach((path) => nodes.push({ path, hop: side * (index + 1) }))
      frontier[side] = shown
    }
  })
  const visible = new Set(nodes.map((node) => node.path))
  return { nodes, edges: repo.edges.filter((edge) => edge.from !== edge.to && visible.has(edge.from) && visible.has(edge.to)), hiddenCount }
}

/** Breadth-first search over relative imports: the first path found is a shortest one. */
export function tracePath(repo: RepoModel, start: string, end: string) {
  const known = new Set(repo.files.map((file) => file.path))
  if (!known.has(start) || !known.has(end)) return []
  if (start === end) return [start]
  const adjacency = new Map<string, string[]>()
  for (const edge of repo.edges) { const list = adjacency.get(edge.from); if (list) list.push(edge.to); else adjacency.set(edge.from, [edge.to]) }
  const queue = [start]
  const previous = new Map<string, string | null>([[start, null]])
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]
    for (const next of adjacency.get(current) ?? []) {
      if (previous.has(next)) continue
      previous.set(next, current)
      if (next === end) {
        const result = [end]
        let node: string | null | undefined = current
        while (node) { result.unshift(node); node = previous.get(node) }
        return result
      }
      queue.push(next)
    }
  }
  return []
}
