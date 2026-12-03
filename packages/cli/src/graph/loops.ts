/**
 * Reference loops (RF-002 `loop`): a node that is only a `$ref` whose chain of `$ref` targets comes back to it
 * (`v1.0: { $ref: ./Node.yaml#/v1.0 }`, or two files that alias each other). Such a reference has no content to
 * resolve to: the lint engine's resolver and the bundle cannot follow it. A recursive schema is not a loop: its `$ref`
 * sits inside content (a property, an item), not at the node the reference names. Deterministic: nodes are visited in
 * code-point order and each loop is reported once, starting at its smallest member.
 */
import { codePointCompare, sortCodePoint } from '../util/index.ts';
import type { RefGraph, ResolvedEdge } from './graph.ts';

const REF_SUFFIX = '/$ref';

/** A reference loop: the `$ref` edges of its members, `first` (the smallest member) first, then in loop order. */
export interface ReferenceLoop {
  readonly first: ResolvedEdge;
  readonly edges: readonly ResolvedEdge[];
}

function nodeKey(file: string, pointer: string): string {
  return `${file}#${pointer}`;
}

/** The reference edges by the node that holds them (a node holds at most one `$ref`). */
function referenceNodes(graph: RefGraph): Map<string, ResolvedEdge> {
  const out = new Map<string, ResolvedEdge>();
  for (const edges of graph.outgoing.values())
    for (const edge of edges)
      if (edge.kind === 'reference') out.set(nodeKey(edge.from, edge.pointer.slice(0, -REF_SUFFIX.length)), edge);
  return out;
}

function compareEdges(a: ResolvedEdge, b: ResolvedEdge): number {
  return codePointCompare(a.from, b.from) || codePointCompare(a.pointer, b.pointer);
}

/** The loop a walk from `start` closes, or `undefined`; marks the nodes it passes (each node is walked once). */
function walkFrom(
  start: ResolvedEdge,
  nodes: ReadonlyMap<string, ResolvedEdge>,
  visited: Set<ResolvedEdge>,
): ReferenceLoop | undefined {
  const path: ResolvedEdge[] = [];
  let edge: ResolvedEdge | undefined = start;
  while (edge !== undefined && !visited.has(edge)) {
    visited.add(edge);
    path.push(edge);
    edge = nodes.get(nodeKey(edge.target.file, edge.target.pointer));
  }
  const at = edge === undefined ? -1 : path.indexOf(edge);
  if (edge === undefined || at < 0) return undefined;
  const loop = path.slice(at);
  const first = loop.reduce((min, item) => (compareEdges(item, min) < 0 ? item : min), edge);
  const index = loop.indexOf(first);
  return { first, edges: [...loop.slice(index), ...loop.slice(0, index)] };
}

/** Every reference loop of a graph, in the order of their first members. */
export function referenceLoops(graph: RefGraph): readonly ReferenceLoop[] {
  const nodes = referenceNodes(graph);
  const visited = new Set<ResolvedEdge>();
  const loops: ReferenceLoop[] = [];
  for (const [, start] of sortCodePoint(nodes.entries(), ([key]) => key)) {
    const loop = walkFrom(start, nodes, visited);
    if (loop !== undefined) loops.push(loop);
  }
  return loops.sort((a, b) => compareEdges(a.first, b.first));
}
