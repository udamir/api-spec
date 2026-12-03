/**
 * The walk over an operation's structure (AD §16.3): the site of a node (pointer, data side, API context), emitting a
 * classified change, walking the differing fields of two objects with a handler table (asd: a field no rule names is
 * an annotation), pairing map keys the way api-smart-diff's mapping resolvers do, and classifying a schema at a site.
 */
import type { ApiContext } from '../report/index.ts';
import { childPointer, codePointCompare, type Json } from '../util/index.ts';
import { materialize, type ModelNode } from './node.ts';
import { flattenRels, schemaChanges, type Lens, type SchemaWalk } from './classifySchema.ts';
import { ANNOTATION, BREAKING, DEPRECATED, type Side, type Verdict } from './classifyRules.ts';
import type { ChangeAction, ClassifiedChange } from './classifyTypes.ts';

/** The operation being classified. */
export interface OperationScope {
  readonly walk: SchemaWalk;
  readonly route: string;
  readonly endpoint?: string;
  readonly out: ClassifiedChange[];
}

export interface Pair {
  readonly before?: ModelNode;
  readonly after?: ModelNode;
}

/** Where a node sits: its pointer, the data side and the API context collected on the way down. */
export interface Site {
  readonly pointer: string;
  readonly side: Side;
  readonly context: ApiContext;
}

const DEPTH = 8;

export function optionalNode(key: 'before' | 'after', node: ModelNode | undefined): Pair {
  return node === undefined ? {} : { [key]: node };
}

export function actionOf(pair: Pair): ChangeAction {
  if (pair.before === undefined) return 'add';
  return pair.after === undefined ? 'remove' : 'replace';
}

function contextOf(scope: OperationScope, site: Site): ApiContext {
  return {
    ...(scope.endpoint === undefined ? {} : { endpoint: scope.endpoint }),
    route: scope.route,
    ...site.context,
  };
}

export function emit(
  scope: OperationScope,
  site: Site,
  change: { keyword: string; pair: Pair; verdict: Verdict },
): void {
  const { before, after } = change.pair;
  scope.out.push({
    ...change.verdict,
    action: actionOf(change.pair),
    keyword: change.keyword,
    pointer: site.pointer,
    context: contextOf(scope, site),
    ...(before === undefined ? {} : { before: materialize(before, DEPTH) }),
    ...(after === undefined ? {} : { after: materialize(after, DEPTH) }),
  });
}

export function entriesOf(node: ModelNode | undefined): readonly (readonly [string, ModelNode])[] {
  return node?.t === 'map' ? node.entries : [];
}

/** The differing keys of two maps in code-point order, with both sides. */
function differing(pair: Pair): [string, Pair][] {
  const before = new Map(entriesOf(pair.before));
  const after = new Map(entriesOf(pair.after));
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort(codePointCompare)
    .map((key): [string, Pair] => [
      key,
      { ...optionalNode('before', before.get(key)), ...optionalNode('after', after.get(key)) },
    ])
    .filter(([, item]) => item.before?.hash !== item.after?.hash);
}

function isMapNode(node: ModelNode | undefined): boolean {
  return node === undefined || node.t === 'map';
}

/** Both sides are maps (or absent). */
export function isMapPair(pair: Pair): boolean {
  return isMapNode(pair.before) && isMapNode(pair.after);
}

/** The differing entries of two maps; a side that is not a map (malformed input) is one uncovered change. */
export function mapPairs(scope: OperationScope, site: Site, pair: Pair): [string, Pair][] {
  if (isMapPair(pair)) return differing(pair);
  emit(scope, site, { keyword: 'value', pair, verdict: { class: BREAKING, rule: 'uncovered' } });
  return [];
}

export function child(site: Site, key: string | number, context: ApiContext = {}): Site {
  return { pointer: childPointer(site.pointer, key), side: site.side, context: { ...site.context, ...context } };
}

/** `deprecated` is its own class; every other field without a rule is an annotation (asd `"/*": allAnnotation`). */
export function fieldVerdict(key: string): Verdict {
  return key === 'deprecated' ? { class: DEPRECATED, rule: 'deprecated' } : { class: ANNOTATION, rule: 'annotation' };
}

export type FieldHandler = (scope: OperationScope, site: Site, pair: Pair, parents: Pair) => void;

/** Walks the differing fields of two objects with a handler table; other fields are annotations (or `deprecated`). */
export function fields(
  scope: OperationScope,
  site: Site,
  pair: Pair,
  table: Readonly<Record<string, FieldHandler>>,
): void {
  for (const [key, item] of mapPairs(scope, site, pair)) {
    const at = child(site, key);
    const handler = Object.hasOwn(table, key) ? table[key] : undefined;
    if (handler !== undefined) handler(scope, at, item, pair);
    else emit(scope, at, { keyword: key, pair: item, verdict: fieldVerdict(key) });
  }
}

/** Schema changes at a site read through `lens`; the schema path is relative to the schema root. */
export function schemaAt(
  scope: OperationScope,
  at: { readonly site: Site; readonly lens: Lens },
  pair: Pair,
): ClassifiedChange[] {
  const { site } = at;
  const out: ClassifiedChange[] = flattenRels(schemaChanges(scope.walk, pair, at.lens)).map((item) => ({
    class: item.class,
    action: item.action,
    keyword: item.keyword,
    rule: item.rule,
    pointer: `${site.pointer}${item.path}`,
    context: contextOf(scope, { ...site, context: { ...site.context, schemaPath: item.path } }),
    ...(item.before === undefined ? {} : { before: item.before }),
    ...(item.after === undefined ? {} : { after: item.after }),
  }));
  return out;
}

/** One key pairing of two maps: the keys of a mapped entry (equal or renamed), or an added or removed one. */
export interface KeyPair {
  /** The before key, else the after key */
  readonly name: string;
  readonly before?: string;
  readonly after?: string;
}

/**
 * Pairs the keys of two maps in passes (asd mapping resolvers): each pass maps every still unmapped before key to the
 * first still unmapped after key it matches; exact keys always pair first.
 */
export function pairKeys(
  before: readonly string[],
  after: readonly string[],
  passes: readonly ((a: string, b: string) => boolean)[],
): KeyPair[] {
  const left = new Set(before);
  const right = new Set(after);
  const pairs: KeyPair[] = [];
  for (const matches of [(a: string, b: string) => a === b, ...passes])
    for (const key of Array.from(left)) {
      const found = Array.from(right).find((other) => matches(key, other));
      if (found === undefined) continue;
      pairs.push({ name: key, before: key, after: found });
      left.delete(key);
      right.delete(found);
    }
  const removed = Array.from(left, (key): KeyPair => ({ name: key, before: key }));
  const added = Array.from(right, (key): KeyPair => ({ name: key, after: key }));
  return [...pairs, ...removed, ...added].sort((a, b) => codePointCompare(a.name, b.name));
}

/** The name of a key pair: its before key, else its after key. */
export function keyName(keys: KeyPair): string {
  return keys.name;
}

/** A map entry paired by `pairKeys`: its keys and its nodes. */
export interface PairedEntry {
  readonly keys: KeyPair;
  readonly nodes: Pair;
}

function nodeAt(map: ReadonlyMap<string, ModelNode>, key: string | undefined): ModelNode | undefined {
  return key === undefined ? undefined : map.get(key);
}

/** The entries of two maps paired by `pairKeys`, without the ones that are the same key with the same value. */
export function pairedEntries(pair: Pair, passes: readonly ((a: string, b: string) => boolean)[]): PairedEntry[] {
  const before = mapOf(pair.before);
  const after = mapOf(pair.after);
  return pairKeys([...before.keys()], [...after.keys()], passes)
    .map((keys) => ({
      keys,
      nodes: {
        ...optionalNode('before', nodeAt(before, keys.before)),
        ...optionalNode('after', nodeAt(after, keys.after)),
      },
    }))
    .filter(({ keys, nodes }) => keys.before !== keys.after || nodes.before?.hash !== nodes.after?.hash);
}

/** A key mapped to another key (a rename the mapping resolver found). */
export function renamedKeys(keys: KeyPair): { from: string; to: string } | undefined {
  const { before, after } = keys;
  return before !== undefined && after !== undefined && before !== after ? { from: before, to: after } : undefined;
}

/** The entries of a map by key. */
export function mapOf(node: ModelNode | undefined): ReadonlyMap<string, ModelNode> {
  return new Map(entriesOf(node));
}

export function valueJson(node: ModelNode): Json {
  return materialize(node, DEPTH);
}
