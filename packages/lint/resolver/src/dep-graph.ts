// The part of dependency-graph 0.11.0 (`DepGraph` with `circular: true`) json-ref-resolver relies on to order its
// inline dereference: insertion-ordered nodes and edges, transitive `dependantsOf` / `dependenciesOf`, and
// `overallOrder`, with the same depth-first visiting order.

interface GraphNode {
  readonly name: string
  /** Dependencies, in the order they were added. */
  readonly out: GraphNode[]
  /** Dependants, in the order they were added. */
  readonly in: GraphNode[]
}

type Direction = "out" | "in"

/** dependency-graph's `createDFS` (non-recursive, cycles tolerated): the nodes reachable from `start`, post-order. */
const depthFirst = (start: GraphNode, direction: Direction, visited: Set<GraphNode>, result: GraphNode[]): void => {
  const inPath = new Set<GraphNode>()
  const todo: { readonly node: GraphNode; processed: boolean }[] = [{ node: start, processed: false }]
  for (let current = todo.at(-1); current !== undefined; current = todo.at(-1)) {
    const node = current.node
    if (current.processed) {
      todo.pop()
      inPath.delete(node)
      visited.add(node)
      result.push(node)
    } else if (visited.has(node) || inPath.has(node)) todo.pop()
    else {
      inPath.add(node)
      for (const next of node[direction].toReversed()) todo.push({ node: next, processed: false })
      current.processed = true
    }
  }
}

export class DepGraph {
  private readonly nodes = new Map<string, GraphNode>()

  /** The node, added when it does not exist yet. */
  private node(name: string): GraphNode {
    let node = this.nodes.get(name)
    if (node === undefined) this.nodes.set(name, (node = { name, out: [], in: [] }))
    return node
  }

  addNode(name: string): void {
    this.node(name)
  }

  /** `from` depends on `to` (both are added when missing). */
  addDependency(from: string, to: string): void {
    const source = this.node(from)
    const target = this.node(to)
    if (!source.out.includes(target)) source.out.push(target)
    if (!target.in.includes(source)) target.in.push(source)
  }

  /** Every node that depends on `name`, directly or not. */
  dependantsOf(name: string): string[] {
    return this.reachable(name, "in")
  }

  /** Every node `name` depends on, directly or not. */
  dependenciesOf(name: string): string[] {
    return this.reachable(name, "out")
  }

  /** Dependencies before dependants: from every node nothing depends on, then from the nodes left (cycles). */
  overallOrder(): string[] {
    const result: GraphNode[] = []
    const visited = new Set<GraphNode>()
    const nodes = [...this.nodes.values()]
    for (const node of nodes) if (node.in.length === 0 && !visited.has(node)) depthFirst(node, "out", visited, result)
    for (const node of nodes) if (!visited.has(node)) depthFirst(node, "out", visited, result)
    return result.map((node) => node.name)
  }

  private reachable(name: string, direction: Direction): string[] {
    const start = this.node(name)
    const result: GraphNode[] = []
    depthFirst(start, direction, new Set(), result)
    return result.filter((node) => node !== start).map((node) => node.name)
  }
}
