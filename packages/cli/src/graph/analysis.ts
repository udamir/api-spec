/**
 * Graph analyses: strongly connected components (cycles between files), reach (the endpoints that reach each file,
 * AD §6.4 rule 3, §8.4) and users. Deterministic: nodes and successors are visited in code-point order.
 */
import { filesOfKind, type Tree } from '../layout/index.ts';
import { sortCodePoint } from '../util/index.ts';
import { targetsOf, type RefGraph } from './graph.ts';

interface NodeInfo {
  readonly index: number;
  low: number;
  onStack: boolean;
}

interface Frame {
  readonly node: string;
  readonly info: NodeInfo;
  readonly successors: readonly string[];
  next: number;
}

interface TarjanState {
  readonly successors: (node: string) => readonly string[];
  readonly info: Map<string, NodeInfo>;
  readonly stack: { readonly node: string; readonly info: NodeInfo }[];
  readonly components: string[][];
}

function open(state: TarjanState, node: string): Frame {
  const info: NodeInfo = { index: state.info.size, low: state.info.size, onStack: true };
  state.info.set(node, info);
  state.stack.push({ node, info });
  return { node, info, successors: state.successors(node), next: 0 };
}

function close(state: TarjanState, frame: Frame): void {
  if (frame.info.low !== frame.info.index) return;
  const component = state.stack.splice(state.stack.findLastIndex((entry) => entry.info === frame.info));
  for (const entry of component) entry.info.onStack = false;
  state.components.push(sortCodePoint(component.map((entry) => entry.node)));
}

/** Advances a frame by one successor: a frame to push for an unvisited successor, or `undefined`. */
function advance(state: TarjanState, frame: Frame, successor: string): Frame | undefined {
  frame.next++;
  const info = state.info.get(successor);
  if (info === undefined) return open(state, successor);
  if (info.onStack) frame.info.low = Math.min(frame.info.low, info.index);
  return undefined;
}

function visit(state: TarjanState, start: string): void {
  const frames: Frame[] = [open(state, start)];
  for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
    const successor = frame.successors[frame.next];
    if (successor !== undefined) {
      const pushed = advance(state, frame, successor);
      if (pushed !== undefined) frames.push(pushed);
      continue;
    }
    frames.pop();
    close(state, frame);
    const parent = frames.at(-1);
    if (parent !== undefined) parent.info.low = Math.min(parent.info.low, frame.info.low);
  }
}

/**
 * Strongly connected components (iterative Tarjan), in reverse topological order: every component comes after the
 * components it references. Members are sorted.
 */
export function stronglyConnected(
  nodes: Iterable<string>,
  successors: (node: string) => readonly string[],
): string[][] {
  const state: TarjanState = { successors, info: new Map(), stack: [], components: [] };
  for (const node of sortCodePoint(nodes)) if (!state.info.has(node)) visit(state, node);
  return state.components;
}

function graphNodes(tree: Tree): string[] {
  return [...tree.files.keys()];
}

/** Cycles between files (RV-015): components of two or more files. A file referencing itself is not a cycle. */
export function fileCycles(tree: Tree, graph: RefGraph): readonly (readonly string[])[] {
  return stronglyConnected(graphNodes(tree), (node) => targetsOf(graph, node)).filter(
    (component) => component.length > 1,
  );
}

/** Every file each file reaches through references, itself included. */
export function closures(tree: Tree, graph: RefGraph): ReadonlyMap<string, ReadonlySet<string>> {
  const successors = (node: string): readonly string[] => targetsOf(graph, node);
  const out = new Map<string, ReadonlySet<string>>();
  for (const component of stronglyConnected(graphNodes(tree), successors)) {
    const below = component.flatMap(successors).flatMap((target) => [...(out.get(target) ?? [])]);
    const reached: ReadonlySet<string> = new Set([...component, ...below]);
    for (const member of component) out.set(member, reached);
  }
  return out;
}

/** The endpoints (endpoint file paths) that reach each file (AD §6.4 rule 3); an endpoint reaches itself. */
export function reach(tree: Tree, graph: RefGraph): ReadonlyMap<string, readonly string[]> {
  const endpoints = new Set(filesOfKind(tree, 'endpoint').map((file) => file.path));
  const out = new Map<string, string[]>();
  for (const [path, reached] of closures(tree, graph)) {
    if (!endpoints.has(path)) continue;
    for (const target of reached) out.set(target, [...(out.get(target) ?? []), path]);
  }
  for (const [target, files] of out) out.set(target, sortCodePoint(files));
  return out;
}
