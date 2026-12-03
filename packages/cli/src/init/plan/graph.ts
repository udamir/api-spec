/**
 * The schema graph of the working document (AD §8.4): component-to-component edges, the uses of every endpoint with its
 * use class (request, parameter, success or error response) and whether the use is a body root, reach (the endpoints
 * that reach a component through any chain), the classes a component is reached in, recursion and discriminator mapping
 * targets.
 */
import { stronglyConnected } from '../../graph/index.ts';
import { object } from '../../oas/index.ts';
import {
  formatPointer,
  getAtPointer,
  getObject,
  getOr,
  getProp,
  isJsonObject,
  isString,
  parsePointer,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { isErrorStatus } from './errors.ts';
import { componentName } from './refs.ts';
import { SCHEMA, eachSchema, mappingRefs } from './walk.ts';

export type UseClass = 'request' | 'parameter' | 'success' | 'error';

export interface Use {
  readonly component: string;
  readonly use: UseClass;
  /** The reference is the schema of a request or response body itself */
  readonly root: boolean;
  /** Pointer of the referring schema in the endpoint content */
  readonly pointer: string;
  /** The reference is a discriminator mapping value */
  readonly mapping: boolean;
}

export interface EndpointContent {
  readonly operationId: string;
  readonly content: JsonObject;
}

export interface SchemaGraph {
  readonly names: readonly string[];
  readonly edges: ReadonlyMap<string, readonly string[]>;
  readonly uses: ReadonlyMap<string, readonly Use[]>;
  readonly reach: ReadonlyMap<string, ReadonlySet<string>>;
  readonly classes: ReadonlyMap<string, ReadonlySet<UseClass>>;
  readonly recursive: ReadonlySet<string>;
  readonly mappingTargets: ReadonlySet<string>;
}

const OPERATION = object('Operation');
const BODY_ROOT = /^(\/callbacks\/[^/]+\/[^/]+\/[^/]+)?\/(requestBody|responses\/[^/]+)\/content\/[^/]+\/schema$/;

function callbackClass(operation: JsonObject, segments: readonly string[]): UseClass {
  const nested = getAtPointer(operation, formatPointer(segments.slice(0, 4)));
  return useClassAt(isJsonObject(nested) ? nested : {}, formatPointer(segments.slice(4)));
}

/** The use class of a schema position inside an Operation Object. */
export function useClassAt(operation: JsonObject, pointer: string): UseClass {
  const segments = parsePointer(pointer) ?? [];
  const [head, second] = segments;
  if (head === 'callbacks') return callbackClass(operation, segments);
  if (head === 'requestBody') return 'request';
  if (head !== 'responses' || second === undefined) return 'parameter';
  const statuses = Object.keys(getObject(operation, 'responses') ?? {});
  return isErrorStatus(second, statuses) ? 'error' : 'success';
}

interface FoundRef {
  readonly name: string;
  readonly pointer: string;
  readonly mapping: boolean;
}

function refsIn(value: Json, context = SCHEMA): FoundRef[] {
  const out: FoundRef[] = [];
  const add = (ref: string, pointer: string, mapping: boolean): void => {
    const name = componentName(ref);
    if (name !== undefined) out.push({ name, pointer, mapping });
  };
  eachSchema(value, context, (node, pointer) => {
    const own = getProp(node, '$ref');
    if (isString(own)) add(own, pointer, false);
    for (const ref of mappingRefs(node)) add(ref, pointer, true);
  });
  return out;
}

function endpointUses(endpoint: EndpointContent, known: ReadonlySet<string>): Use[] {
  return refsIn(endpoint.content, OPERATION)
    .filter((ref) => known.has(ref.name))
    .map((ref) => ({
      component: ref.name,
      use: useClassAt(endpoint.content, ref.pointer),
      root: !ref.mapping && BODY_ROOT.test(ref.pointer),
      pointer: ref.pointer,
      mapping: ref.mapping,
    }));
}

/** Every component reachable from `start` through the edges (`start` included). */
export function closureOf(start: string, edges: ReadonlyMap<string, readonly string[]>): Set<string> {
  const seen = new Set<string>();
  const stack = [start];
  for (let name = stack.pop(); name !== undefined; name = stack.pop()) {
    if (seen.has(name)) continue;
    seen.add(name);
    stack.push(...getOr(edges, name, []));
  }
  return seen;
}

function reachOf(uses: ReadonlyMap<string, readonly Use[]>, edges: ReadonlyMap<string, readonly string[]>) {
  const reach = new Map<string, Set<string>>();
  const classes = new Map<string, Set<UseClass>>();
  for (const [operationId, list] of uses)
    for (const use of list)
      for (const name of closureOf(use.component, edges)) {
        reach.set(name, getOr(reach, name, new Set<string>()).add(operationId));
        classes.set(name, getOr(classes, name, new Set<UseClass>()).add(use.use));
      }
  return { reach, classes };
}

/** Builds the schema graph of the component schemas and the endpoints. */
export function buildSchemaGraph(schemas: JsonObject, endpoints: readonly EndpointContent[]): SchemaGraph {
  const names = sortCodePoint(Object.keys(schemas));
  const known = new Set(names);
  const edges = new Map<string, string[]>();
  const mappingTargets = new Set<string>();
  for (const [name, value] of Object.entries(schemas)) {
    const refs = refsIn(value).filter((ref) => known.has(ref.name));
    edges.set(name, sortCodePoint(new Set(refs.map((ref) => ref.name))));
    for (const ref of refs) if (ref.mapping) mappingTargets.add(ref.name);
  }
  const uses = new Map(endpoints.map((endpoint) => [endpoint.operationId, endpointUses(endpoint, known)]));
  for (const list of uses.values()) for (const use of list) if (use.mapping) mappingTargets.add(use.component);
  const { reach, classes } = reachOf(uses, edges);
  const components = stronglyConnected(names, (name) => getOr(edges, name, []));
  const selfLoop = (member: string): boolean => getOr(edges, member, []).includes(member);
  const recursive = new Set(
    components.flatMap((members) => (members.length > 1 || members.some(selfLoop) ? members : [])),
  );
  return { names, edges, uses, reach, classes, recursive, mappingTargets };
}
