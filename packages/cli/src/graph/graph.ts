/**
 * The typed reference graph of a tree (AD §4.2, §11.2 step 4, §16.1 `graph`): every `$ref` and every discriminator
 * mapping of every file, resolved to a target file and pointer, with the use context it appears in (request, response,
 * parameter, header, example, or schema-in-schema). The root index of `openapi.yaml` is derived, not a reference of the
 * tree, and is left out. Opaque positions (example values, defaults, extensions) are not entered, so a `$ref` inside an
 * example value is data, not a reference.
 */
import { ROOT_CONTEXTS, walkContexts, type ContextNode } from '../oas/index.ts';
import { formatRoute, rootKindOf, stripRootIndex, type Tree, type TreeFile } from '../layout/index.ts';
import { resolveReference, type ReferenceProblem } from '../revision/index.ts';
import {
  childPointer,
  getProp,
  isJsonObject,
  isString,
  optional,
  parsePointer,
  pushTo,
  sortCodePoint,
  type Json,
} from '../util/index.ts';

/** Where a reference is used. `schema`: inside a model file (schema-in-schema). */
export type UseDirection = 'request' | 'response' | 'parameter' | 'header' | 'example' | 'schema';

export interface UseContext {
  readonly direction: UseDirection;
  /** The endpoint route (`GET /orders/{id}`) for references inside an endpoint file */
  readonly endpoint?: string;
  readonly status?: string;
  readonly mediaType?: string;
  /** Inside a callback of the endpoint */
  readonly callback?: boolean;
}

/** `reference`: a `$ref`; `mapping`: a discriminator mapping value naming a file. */
export type EdgeKind = 'reference' | 'mapping';

export interface EdgeTarget {
  /** Repository path of the target file */
  readonly file: string;
  /** Decoded fragment pointer (`/v1.0/BadRequest`, `''` for the whole file) */
  readonly pointer: string;
  /** The version the fragment names, if any */
  readonly version?: string;
  /** The pointer after the version segment */
  readonly rest: string;
}

export interface Edge {
  readonly kind: EdgeKind;
  /** The file the reference is written in */
  readonly from: string;
  /** File pointer of the `$ref` member or the mapping value */
  readonly pointer: string;
  /** The reference text as written */
  readonly ref: string;
  readonly use: UseContext;
  /** The resolved target, when the reference resolves to a file of the tree */
  readonly target?: EdgeTarget;
  /** Why it does not: a malformed or forbidden reference, or `missing-file` */
  readonly problem?: ReferenceProblem | 'missing-file';
}

/** An edge whose reference resolves to a file of the tree. */
export interface ResolvedEdge extends Edge {
  readonly target: EdgeTarget;
}

export interface RefGraph {
  /** Every edge, by source file then pointer */
  readonly edges: readonly Edge[];
  /** Resolved edges by source file */
  readonly outgoing: ReadonlyMap<string, readonly ResolvedEdge[]>;
  /** Resolved edges by target file */
  readonly incoming: ReadonlyMap<string, readonly ResolvedEdge[]>;
}

type Segments = readonly string[];

function responseUse(segments: Segments, base: Pick<UseContext, 'endpoint' | 'callback'>): UseContext {
  const [, status, part, mediaType] = segments;
  const header = part === 'headers';
  return {
    ...base,
    direction: header ? 'header' : 'response',
    ...(status === undefined ? {} : { status }),
    ...(part === 'content' && mediaType !== undefined ? { mediaType } : {}),
  };
}

function operationUse(segments: Segments, base: Pick<UseContext, 'endpoint' | 'callback'>): UseContext {
  const [first, , mediaType] = segments;
  if (segments.at(-2) === 'examples') return { ...base, direction: 'example' };
  if (first === 'requestBody')
    return { ...base, direction: 'request', ...(mediaType === undefined ? {} : { mediaType }) };
  if (first === 'responses') return responseUse(segments, base);
  return { ...base, direction: 'parameter' };
}

/** The use context of a reference at `pointer` (the pointer of the node holding it) in an endpoint file. */
export function endpointUse(endpoint: string | undefined, pointer: string): UseContext {
  const segments = parsePointer(pointer) ?? [];
  const base = endpoint === undefined ? {} : { endpoint };
  if (segments[0] !== 'callbacks') return operationUse(segments, base);
  return operationUse(segments.slice(4), { ...base, callback: true });
}

function useOf(file: TreeFile, pointer: string): UseContext {
  if (file.kind === 'endpoint')
    return endpointUse(file.route === undefined ? undefined : formatRoute(file.route), pointer);
  return { direction: file.kind === 'example-model' || file.kind === 'endpoint-examples' ? 'example' : 'schema' };
}

interface EdgeInput {
  readonly file: TreeFile;
  /** Pointer of the node that holds the reference (decides the use context) */
  readonly holder: string;
  readonly pointer: string;
  readonly ref: string;
  readonly kind: EdgeKind;
}

function edge(tree: Tree, input: EdgeInput): Edge {
  const { file, pointer, ref, kind } = input;
  const base = { kind, from: file.path, pointer, ref, use: useOf(file, input.holder) };
  const resolved = resolveReference(file.path, ref);
  if (!resolved.ok) return { ...base, problem: resolved.problem };
  if (!tree.files.has(resolved.file)) return { ...base, problem: 'missing-file' };
  const target = {
    file: resolved.file,
    pointer: resolved.pointer,
    rest: resolved.rest,
    ...optional('version', resolved.version),
  };
  return { ...base, target };
}

/** A discriminator mapping value that names a file (not a bare component name). */
function isFileMapping(value: string): boolean {
  return value.includes('/') || value.includes('#') || value.endsWith('.yaml');
}

function nodeEdges(tree: Tree, file: TreeFile, node: ContextNode): Edge[] {
  const { value, context, pointer } = node;
  if (!isJsonObject(value) || context.kind !== 'object') return [];
  const ref = getProp(value, '$ref');
  const own = isString(ref)
    ? [edge(tree, { file, holder: pointer, pointer: childPointer(pointer, '$ref'), ref, kind: 'reference' })]
    : [];
  if (context.type !== 'Discriminator') return own;
  const mapping = getProp(value, 'mapping');
  const entries = isJsonObject(mapping) ? Object.entries(mapping) : [];
  return entries.flatMap(([name, target]) =>
    isString(target) && isFileMapping(target)
      ? [
          edge(tree, {
            file,
            holder: pointer,
            pointer: childPointer(childPointer(pointer, 'mapping'), name),
            ref: target,
            kind: 'mapping',
          }),
        ]
      : [],
  );
}

function walkedValue(file: TreeFile): Json {
  return file.kind === 'openapi' ? stripRootIndex(file.value) : file.value;
}

function fileEdges(tree: Tree, file: TreeFile): Edge[] {
  if (!file.parsed) return [];
  const root = ROOT_CONTEXTS[rootKindOf(file.kind)];
  return [...walkContexts(walkedValue(file), root)].flatMap((node) => nodeEdges(tree, file, node));
}

function group(edges: readonly ResolvedEdge[], key: (edge: ResolvedEdge) => string): Map<string, ResolvedEdge[]> {
  const out = new Map<string, ResolvedEdge[]>();
  for (const item of edges) pushTo(out, key(item), item);
  return out;
}

function isResolved(item: Edge): item is ResolvedEdge {
  return item.target !== undefined;
}

/** Builds the reference graph of a tree. */
/** Graphs by tree: a tree never changes, and one command often asks for the graph of the same tree several times. */
const GRAPHS = new WeakMap<Tree, RefGraph>();

export function buildGraph(tree: Tree): RefGraph {
  const known = GRAPHS.get(tree);
  if (known !== undefined) return known;
  const graph = graphOf(tree);
  GRAPHS.set(tree, graph);
  return graph;
}

function graphOf(tree: Tree): RefGraph {
  const edges = [...tree.files.values()].flatMap((file) => fileEdges(tree, file));
  const resolved = edges.filter(isResolved);
  return {
    edges,
    outgoing: group(resolved, (item) => item.from),
    incoming: group(resolved, (item) => item.target.file),
  };
}

/** The files that reference `file` (its users), in path order, `file` itself excluded. */
export function usersOf(graph: RefGraph, file: string): readonly string[] {
  const users = new Set((graph.incoming.get(file) ?? []).map((item) => item.from));
  users.delete(file);
  return sortCodePoint(users);
}

/** The files `file` references directly, in path order. */
export function targetsOf(graph: RefGraph, file: string): readonly string[] {
  return sortCodePoint(new Set((graph.outgoing.get(file) ?? []).map((item) => item.target.file)));
}
