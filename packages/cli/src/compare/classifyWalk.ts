/**
 * The shared state and helpers of the schema walk (`classifySchema.ts`, `classifyKeywords.ts`): a change relative to
 * the compared schema, the lens a schema is read through (data side, negation, body root, XML, required property),
 * the site of one keyword and the conversions from model nodes to the values the rules read.
 */
import { canonicalJson, childPointer, isJsonArray, isString, sortCodePoint, type Json } from '../util/index.ts';
import { formatSelector, selectorText } from '../paths/index.ts';
import { childOf, materialize, type ModelNode } from './node.ts';
import { verdictOf, type KeywordChange, type Lookup, type RuleSpec, type Side, type Verdict } from './classifyRules.ts';
import type { ChangeAction, ChangeClass } from './classifyTypes.ts';

/** A change relative to the compared schema root. */
export interface SchemaRel {
  readonly path: string;
  readonly action: ChangeAction;
  readonly keyword: string;
  readonly rule: string;
  readonly class: ChangeClass;
  readonly before?: Json;
  readonly after?: Json;
}

/**
 * The changes of a compared subschema under a path relative to the schema holding it: the subschema's memoized list,
 * shared by every path that reaches it, so a list costs its own items however many paths lead to it.
 */
export interface NestedRels {
  readonly path: string;
  readonly nested: readonly SchemaItem[];
}

/** A change, or the changes of a compared subschema (`NestedRels`). */
export type SchemaItem = SchemaRel | NestedRels;

/** State of one classification: the memo and the cycle pairing in force. */
export interface SchemaWalk {
  readonly memo: Map<string, readonly SchemaItem[]>;
  cycle: { readonly key: string; readonly map: ReadonlyMap<number, number> } | undefined;
}

export function newSchemaWalk(): SchemaWalk {
  return { memo: new Map(), cycle: undefined };
}

/** How a schema is read: the data side and what the rules need to know about its place. */
export interface Lens {
  readonly side: Side;
  /** Inside an odd number of `not` */
  readonly negated: boolean;
  /** The schema of a request or response body, not a subschema (asd `isBodyRoot`) */
  readonly root: boolean;
  /** Used in an XML media type */
  readonly xml: boolean;
  /** A property its object lists in `required` */
  readonly required: boolean;
}

/** A lens for data on `side`; the other flags off unless given. */
export function lensOf(side: Side, flags: Partial<Omit<Lens, 'side'>> = {}): Lens {
  return { side, negated: false, root: false, xml: false, required: false, ...flags };
}

/** A subschema of a schema read through `lens`: not a body root, not a required property unless said. */
export function nested(lens: Lens, required = false): Lens {
  return { ...lens, root: false, required };
}

export function lensKey(lens: Lens): string {
  return `${lens.side}${lens.negated ? '!' : ''}${lens.root ? 'r' : ''}${lens.xml ? 'x' : ''}${lens.required ? 'q' : ''}`;
}

export interface Pair {
  readonly before?: ModelNode;
  readonly after?: ModelNode;
}

/** A keyword of two schemas being compared. */
export interface KeywordSite {
  readonly keyword: string;
  readonly path: string;
  readonly lens: Lens;
  readonly pair: Pair;
  /** The schemas holding the keyword */
  readonly parents: { readonly before: ModelNode; readonly after: ModelNode };
  /** Classifies two subschemas (relative paths) */
  readonly recurse: (pair: Pair, lens: Lens) => readonly SchemaItem[];
}

const MATERIALIZE_DEPTH = 8;

export function valueOf(node: ModelNode | undefined): Json | undefined {
  return node === undefined ? undefined : materialize(node, MATERIALIZE_DEPTH);
}

export function actionOf(pair: Pair): ChangeAction {
  if (pair.before === undefined) return 'add';
  return pair.after === undefined ? 'remove' : 'replace';
}

export function rel(path: string, keyword: string, pair: Pair, verdict: Verdict): SchemaRel {
  const before = valueOf(pair.before);
  const after = valueOf(pair.after);
  return {
    path,
    action: actionOf(pair),
    keyword,
    ...verdict,
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  };
}

/** The changes of a subschema under `path`: one item that shares the list (none when the list is empty). */
export function prefixed(items: readonly SchemaItem[], path: string): SchemaItem[] {
  return items.length === 0 ? [] : [{ path, nested: items }];
}

function flattenInto(
  out: SchemaRel[],
  seen: Set<readonly SchemaItem[]>,
  at: { items: readonly SchemaItem[]; prefix: string },
): void {
  for (const item of at.items) {
    if (!('nested' in item)) out.push({ ...item, path: `${at.prefix}${item.path}` });
    else if (!seen.has(item.nested)) {
      seen.add(item.nested);
      flattenInto(out, seen, { items: item.nested, prefix: `${at.prefix}${item.path}` });
    }
  }
}

/**
 * The changes with paths relative to the classified root, in walk order. A compared subschema (a node pair of the
 * Merkle DAG read through one lens) is reported once, under the first path that reaches it: a schema shared through
 * many reference paths gives one change per changed node, not one per path.
 */
export function flattenRels(items: readonly SchemaItem[]): SchemaRel[] {
  const out: SchemaRel[] = [];
  flattenInto(out, new Set(), { items, prefix: '' });
  return out;
}

export function isMap(node: ModelNode | undefined): boolean {
  return node !== undefined && (node.t === 'map' || node.t === 'omap');
}

export function entriesOf(node: ModelNode | undefined): readonly (readonly [string, ModelNode])[] {
  return node !== undefined && (node.t === 'map' || node.t === 'omap') ? node.entries : [];
}

export function itemsOf(node: ModelNode | undefined): readonly ModelNode[] {
  return node?.t === 'seq' ? node.items : [];
}

/** Values of a set-valued keyword (`type`, `enum`, `required`): the items of a list, or the single value. */
export function membersOf(node: ModelNode | undefined): Json[] {
  if (node === undefined) return [];
  const value = materialize(node, MATERIALIZE_DEPTH);
  return isJsonArray(value) ? [...value] : [value];
}

export function optionalNode(key: 'before' | 'after', node: ModelNode | undefined): Pair {
  return node === undefined ? {} : { [key]: node };
}

export function isFalse(node: ModelNode | undefined): boolean {
  return node?.t === 'leaf' && node.value === false;
}

/** `true` or `{}`: the schema every value satisfies. */
export function isTrue(node: ModelNode | undefined): boolean {
  return (isMap(node) && entriesOf(node).length === 0) || (node?.t === 'leaf' && node.value === true);
}

/** The keywords of a schema node as JSON, for the rules (shallow: two levels). */
export function lookup(node: ModelNode | undefined): Lookup {
  return (key) => {
    const child = childOf(node, key);
    return child === undefined ? undefined : materialize(child, 2);
  };
}

/** The change a rule reads at a keyword site. */
export function keywordChange(at: KeywordSite, pair: Pair = at.pair): KeywordChange {
  const before = valueOf(pair.before);
  const after = valueOf(pair.after);
  return {
    keyword: at.keyword,
    action: actionOf(pair),
    side: at.lens.side,
    negated: at.lens.negated,
    xml: at.lens.xml,
    requiredProperty: at.lens.required,
    parents: { before: lookup(at.parents.before), after: lookup(at.parents.after) },
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  };
}

/** One change at a keyword site, classified by a rule. */
export function ruleRel(at: KeywordSite, spec: RuleSpec, pair: Pair = at.pair): SchemaRel {
  return rel(at.path, at.keyword, pair, verdictOf(spec, keywordChange(at, pair)));
}

export function memberRel(
  at: KeywordSite,
  value: Json,
  change: { action: 'add' | 'remove'; verdict: Verdict },
): SchemaRel {
  const path = childPointer(at.path, formatSelector({ kind: 'value', text: selectorText(value) }));
  const side = change.action === 'add' ? { after: value } : { before: value };
  return { path, action: change.action, keyword: at.keyword, ...change.verdict, ...side };
}

function keySet(list: readonly Json[]): Set<string> {
  return new Set(list.map(canonicalJson));
}

/** Members added and removed between two set-valued keywords, by canonical JSON. */
export function memberDiff(pair: Pair): { added: Json[]; removed: Json[] } {
  const before = membersOf(pair.before);
  const after = membersOf(pair.after);
  const had = keySet(before);
  const has = keySet(after);
  return {
    added: sortCodePoint(
      after.filter((value) => !had.has(canonicalJson(value))),
      selectorText,
    ),
    removed: sortCodePoint(
      before.filter((value) => !has.has(canonicalJson(value))),
      selectorText,
    ),
  };
}

/** The names a schema lists in `required`. */
export function requiredNames(schema: ModelNode | undefined): Set<string> {
  return new Set(membersOf(childOf(schema, 'required')).filter(isString));
}

/** The keyword sorted union of two maps' keys. */
export function unionKeys(before: ReadonlyMap<string, ModelNode>, after: ReadonlyMap<string, ModelNode>): string[] {
  return sortCodePoint(new Set([...before.keys(), ...after.keys()]));
}

export function pairAt(
  before: ReadonlyMap<string, ModelNode>,
  after: ReadonlyMap<string, ModelNode>,
  key: string,
): Pair {
  return { ...optionalNode('before', before.get(key)), ...optionalNode('after', after.get(key)) };
}
