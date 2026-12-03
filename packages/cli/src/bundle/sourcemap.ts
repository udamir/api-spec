/**
 * Source maps (AD §14.1 `<name>.map.json`): every pointer of an output document → the tree file, file pointer and
 * range it comes from. An output node is traced back into the pre-normalization document (assembled, markers hoisted)
 * as a list of candidate nodes: the node itself, then what a merge brings into it (its `allOf` members and `$ref`
 * target, transitively). An output member comes from the first candidate that has it, so a projection's own sibling
 * wins over the base schema it narrows. The `allOf` the generator form wraps a projection in stays at the projection;
 * a split component (`<Name>Request`) maps to its original; hoisted components map to the inline node they came from.
 * A pointer is listed only when its origin is not its parent's origin extended by the member name.
 */
import type { Origin, OriginIndex } from '../assemble/index.ts';
import type { SourceRange } from '../report/index.ts';
import {
  childPointer,
  formatPointer,
  getAtPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  parsePointer,
  type Json,
  type JsonObject,
} from '../util/index.ts';

export interface SourceMapEntry {
  readonly file: string;
  readonly pointer: string;
  readonly role: Origin['role'];
  readonly range?: SourceRange;
}

export interface SourceMap {
  readonly version: 1;
  /** The output file name */
  readonly output: string;
  /** `sha256:<hex>` of the tree */
  readonly sourceDigest: string;
  readonly mappings: Readonly<Record<string, SourceMapEntry>>;
}

/** How output pointers lead back to the tree. */
export interface Lineage {
  /** The document before projection normalization and merging (assembled, markers hoisted) */
  readonly pre: JsonObject;
  /** Pre-document pointer prefixes that came from elsewhere in the assembled document (hoisted components) */
  readonly relocations: ReadonlyMap<string, string>;
  /** Output component names that stand for a pre-document component (position splits) */
  readonly renamed: ReadonlyMap<string, string>;
  readonly origins: OriginIndex;
}

/** Pre-document pointers an output node comes from, the first one winning. */
type Candidates = readonly string[];

const MAX_CANDIDATES = 32;

/** The pointer an internal reference names, or `undefined`. */
function targetOf(ref: Json | undefined): string | undefined {
  if (typeof ref !== 'string' || !ref.startsWith('#')) return undefined;
  try {
    const decoded = decodeURIComponent(ref.slice(1));
    return parsePointer(decoded) === undefined ? undefined : decoded;
  } catch {
    return undefined;
  }
}

/** A node and, transitively, its `allOf` members and `$ref` target. */
function expand(pre: JsonObject, pointer: string, into: string[]): void {
  if (into.includes(pointer) || into.length >= MAX_CANDIDATES) return;
  into.push(pointer);
  const value = getAtPointer(pre, pointer);
  if (!isJsonObject(value)) return;
  const members = getProp(value, 'allOf');
  if (isJsonArray(members))
    for (const index of members.keys()) expand(pre, childPointer(childPointer(pointer, 'allOf'), index), into);
  const target = targetOf(getProp(value, '$ref'));
  if (target !== undefined) expand(pre, target, into);
}

function step(lineage: Lineage, candidates: Candidates, key: string): Candidates {
  const expanded: string[] = [];
  for (const pointer of candidates) expand(lineage.pre, pointer, expanded);
  return expanded.flatMap((pointer) => {
    const value = getAtPointer(lineage.pre, pointer);
    return (isJsonObject(value) || isJsonArray(value)) && Object.hasOwn(value, key) ? [childPointer(pointer, key)] : [];
  });
}

/** A projection the generator form wrapped: `{ $ref, …siblings }` without `allOf` in the pre document. */
function isWrapped(lineage: Lineage, candidates: Candidates): boolean {
  const value = candidates[0] === undefined ? undefined : getAtPointer(lineage.pre, candidates[0]);
  return isJsonObject(value) && !Object.hasOwn(value, 'allOf') && getProp(value, '$ref') !== undefined;
}

/** The candidates of an output member: renamed components, the generator's `allOf` wrapper, then `step`. */
function next(lineage: Lineage, candidates: Candidates, key: string, parentKey: string): Candidates {
  const original = candidates[0] === '/components/schemas' ? lineage.renamed.get(key) : undefined;
  if (original !== undefined) return [childPointer('/components/schemas', original)];
  if ((key === 'allOf' || parentKey === 'allOf') && isWrapped(lineage, candidates)) return candidates;
  return step(lineage, candidates, key);
}

function relocate(lineage: Lineage, pointer: string): string {
  for (const [prefix, source] of lineage.relocations)
    if (pointer === prefix || pointer.startsWith(`${prefix}/`)) return `${source}${pointer.slice(prefix.length)}`;
  return pointer;
}

function entryOf(origin: Origin): SourceMapEntry {
  return {
    file: origin.file,
    pointer: origin.pointer,
    role: origin.role,
    ...(origin.range === undefined ? {} : { range: origin.range }),
  };
}

interface Walk {
  readonly lineage: Lineage;
  readonly mappings: Record<string, SourceMapEntry>;
}

interface Node {
  readonly value: Json;
  readonly pointer: string;
  readonly key: string;
  readonly candidates: Candidates;
  readonly origin: Origin | undefined;
}

function membersOf(value: Json): [string, Json][] {
  if (isJsonArray(value)) return value.map((item, index) => [String(index), item]);
  return isJsonObject(value) ? Object.entries(value) : [];
}

function originOf(walk: Walk, candidates: Candidates): Origin | undefined {
  const [first] = candidates;
  return first === undefined ? undefined : walk.lineage.origins.lookup(relocate(walk.lineage, first));
}

function extended(origin: Origin | undefined, member: string): Origin | undefined {
  return origin === undefined ? undefined : { ...origin, pointer: childPointer(origin.pointer, member) };
}

function visit(walk: Walk, node: Node): void {
  for (const [member, item] of membersOf(node.value)) {
    const pointer = childPointer(node.pointer, member);
    const candidates = next(walk.lineage, node.candidates, member, node.key);
    const found = originOf(walk, candidates);
    const expected = extended(node.origin, member);
    if (found !== undefined && (expected?.file !== found.file || expected.pointer !== found.pointer))
      walk.mappings[pointer] = entryOf(found);
    visit(walk, { value: item, pointer, key: member, candidates, origin: found ?? expected });
  }
}

/** The source map of an output document. */
export function sourceMap(input: {
  readonly output: Json;
  readonly lineage: Lineage;
  readonly file: string;
  readonly sourceDigest: string;
}): SourceMap {
  const walk: Walk = { lineage: input.lineage, mappings: {} };
  const root = input.lineage.origins.lookup('');
  if (root !== undefined) walk.mappings[''] = entryOf(root);
  visit(walk, { value: input.output, pointer: '', key: '', candidates: [''], origin: root });
  return { version: 1, output: input.file, sourceDigest: `sha256:${input.sourceDigest}`, mappings: walk.mappings };
}

/** Resolves a pointer of an output through its source map: the nearest listed ancestor plus the rest. */
export function lookupSourceMap(map: SourceMap, pointer: string): { file: string; pointer: string } | undefined {
  const segments = parsePointer(pointer) ?? [];
  for (let length = segments.length; length >= 0; length--) {
    const hit = map.mappings[formatPointer(segments.slice(0, length))];
    if (hit !== undefined) return { file: hit.file, pointer: `${hit.pointer}${formatPointer(segments.slice(length))}` };
  }
  return undefined;
}

/** Output component names of position splits → the component they stand for. */
export function renamedComponents(
  splits: ReadonlyMap<string, { readonly request: string; readonly response: string }>,
): Map<string, string> {
  return new Map(
    [...splits].flatMap(([name, variants]): [string, string][] => [
      [variants.request, name],
      [variants.response, name],
    ]),
  );
}
