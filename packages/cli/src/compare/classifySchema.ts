/**
 * Schema classification over effective-model nodes (AD §16.3): two schema nodes are walked in parallel, descending only
 * where hashes differ; every differing keyword gets a verdict from `classifyRules.ts` for the side of the data.
 * Results are memoized per node pair, side and cycle pairing, so a schema shared by many operations is compared once.
 * Reference cycles are compared member by member, paired as the equality gate pairs them; a `$cycle` leaf is equal to
 * its paired member's.
 */
import { stripVersionFragment } from '../revision/index.ts';
import {
  canonicalJson,
  childPointer,
  codePointCompare,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  sortCodePoint,
  type Json,
} from '../util/index.ts';
import { formatSelector, selectorText } from '../paths/index.ts';
import { pairCycleMembers } from './difference.ts';
import { childOf, materialize, type ModelNode } from './node.ts';
import {
  ANNOTATION,
  BREAKING,
  NON_BREAKING,
  invertSide,
  keywordVerdict,
  loosen,
  tighten,
  type Side,
  type Verdict,
} from './classifyRules.ts';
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

/** State of one classification: the memo and the cycle pairing in force. */
export interface SchemaWalk {
  readonly memo: Map<string, readonly SchemaRel[]>;
  cycle: { readonly key: string; readonly map: ReadonlyMap<number, number> } | undefined;
}

export function newSchemaWalk(): SchemaWalk {
  return { memo: new Map(), cycle: undefined };
}

const MATERIALIZE_DEPTH = 8;

function valueOf(node: ModelNode | undefined): Json | undefined {
  return node === undefined ? undefined : materialize(node, MATERIALIZE_DEPTH);
}

interface Pair {
  readonly before?: ModelNode;
  readonly after?: ModelNode;
}

function actionOf(pair: Pair): ChangeAction {
  if (pair.before === undefined) return 'add';
  return pair.after === undefined ? 'remove' : 'replace';
}

function rel(path: string, keyword: string, pair: Pair, verdict: Verdict): SchemaRel {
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

function prefixed(rels: readonly SchemaRel[], path: string): SchemaRel[] {
  return rels.map((item) => ({ ...item, path: `${path}${item.path}` }));
}

function isMap(node: ModelNode): boolean {
  return node.t === 'map' || node.t === 'omap';
}

function entriesOf(node: ModelNode | undefined): readonly (readonly [string, ModelNode])[] {
  return node !== undefined && (node.t === 'map' || node.t === 'omap') ? node.entries : [];
}

/** Values of a set-valued keyword (`type`, `enum`, `required`): the items of a list, or the single value. */
function membersOf(node: ModelNode | undefined): Json[] {
  if (node === undefined) return [];
  const value = materialize(node, MATERIALIZE_DEPTH);
  return isJsonArray(value) ? [...value] : [value];
}

function unresolvedRef(node: ModelNode): string | undefined {
  const ref = node.t === 'leaf' && isJsonObject(node.value) ? getProp(node.value, '$unresolved') : undefined;
  return isString(ref) ? ref : undefined;
}

function isFalse(node: ModelNode): boolean {
  return node.t === 'leaf' && node.value === false;
}

function isKeywordMap(node: ModelNode): boolean {
  return isMap(node) && entriesOf(node).length > 0;
}

function isTrue(node: ModelNode): boolean {
  return isMap(node) && entriesOf(node).length === 0;
}

/** Two nodes that are not both keyword maps: references, `false`, `true` and other shapes. */
function shapeVerdict(before: ModelNode, after: ModelNode, side: Side): Verdict {
  const from = unresolvedRef(before);
  const to = unresolvedRef(after);
  if (from !== undefined && to !== undefined) {
    const moved = stripVersionFragment(from) === stripVersionFragment(to);
    return moved ? { class: ANNOTATION, rule: 'reference-move' } : { class: BREAKING, rule: 'reference' };
  }
  if (isFalse(after) || isTrue(before)) return { class: tighten(side), rule: 'schema-shape' };
  if (isFalse(before) || isTrue(after)) return { class: loosen(side), rule: 'schema-shape' };
  return { class: BREAKING, rule: 'schema-shape' };
}

function cycleTarget(walk: SchemaWalk, before: ModelNode, after: ModelNode): SchemaRel[] {
  const paired = before.t === 'cycle' && after.t === 'cycle' && walk.cycle?.map.get(before.n) === after.n;
  return paired ? [] : [rel('', '$ref', { before, after }, { class: BREAKING, rule: 'cycle-member' })];
}

const COMPONENT_SCHEMA = /^\/components\/schemas\/([^/]+)$/;

/**
 * The path of a non-root member of a reference cycle: `/$cycle/<model name>` (the component it was built from), so
 * reports name the model; its canonical index for a member that is not a component schema.
 */
function memberPath(member: ModelNode, index: number): string {
  const name = COMPONENT_SCHEMA.exec(member.src)?.[1];
  return `/$cycle/${name ?? String(index)}`;
}

/** Both nodes are members of reference cycles: the members are compared pairwise under the pairing. */
function cycleChanges(walk: SchemaWalk, before: ModelNode, after: ModelNode, side: Side): SchemaRel[] {
  const [left, right] = [before.scc, after.scc];
  /* v8 ignore next -- the caller checks both tables */
  if (left === undefined || right === undefined) return [];
  const saved = walk.cycle;
  const map = pairCycleMembers(left, right);
  walk.cycle = { key: `${before.hash}|${after.hash}`, map };
  const out: SchemaRel[] = [];
  const seen = new Set<number>();
  left.members.forEach((member, index) => {
    const paired = map.get(index);
    const other = paired === undefined ? undefined : right.members[paired];
    if (paired !== undefined) seen.add(paired);
    const path = index === left.index ? '' : memberPath(member, index);
    if (other === undefined) out.push(rel(path, '$ref', { before: member }, { class: BREAKING, rule: 'cycle-member' }));
    else out.push(...prefixed(schemaChanges(walk, { before: member, after: other }, side), path));
  });
  right.members.forEach((member, index) => {
    if (!seen.has(index))
      out.push(rel(memberPath(member, index), '$ref', { after: member }, { class: BREAKING, rule: 'cycle-member' }));
  });
  walk.cycle = saved;
  return out;
}

type Handler = (walk: SchemaWalk, at: KeywordSite) => SchemaRel[];

interface KeywordSite {
  readonly keyword: string;
  readonly path: string;
  readonly side: Side;
  readonly pair: Pair;
  /** The schemas holding the keyword */
  readonly parents: { readonly before: ModelNode; readonly after: ModelNode };
}

function wholeKeyword(_walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const verdict = keywordVerdict({
    keyword: at.keyword,
    action: actionOf(at.pair),
    side: at.side,
    ...optionalValue('before', valueOf(at.pair.before)),
    ...optionalValue('after', valueOf(at.pair.after)),
  });
  return [rel(at.path, at.keyword, at.pair, verdict)];
}

function optionalValue(key: 'before' | 'after', value: Json | undefined): { before?: Json; after?: Json } {
  return value === undefined ? {} : { [key]: value };
}

function memberRel(at: KeywordSite, value: Json, change: { action: 'add' | 'remove'; verdict: Verdict }): SchemaRel {
  const path = childPointer(at.path, formatSelector({ kind: 'value', text: selectorText(value) }));
  const side = change.action === 'add' ? { after: value } : { before: value };
  return { path, action: change.action, keyword: at.keyword, ...change.verdict, ...side };
}

function keySet(list: readonly Json[]): Set<string> {
  return new Set(list.map(canonicalJson));
}

/** Members added and removed between two set-valued keywords, by canonical JSON. */
function memberDiff(at: KeywordSite): { added: Json[]; removed: Json[] } {
  const before = membersOf(at.pair.before);
  const after = membersOf(at.pair.after);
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

/** `type` and `enum`: a member added loosens, a member removed tightens; the keyword itself is a constraint. */
function valueSet(_walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const rule = at.keyword === 'type' ? 'type' : 'enum';
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [rel(at.path, at.keyword, at.pair, keywordRule(at, `${rule}-keyword`))];
  const { added, removed } = memberDiff(at);
  if (added.length === 0 && removed.length === 0)
    return [rel(at.path, at.keyword, at.pair, { class: ANNOTATION, rule: 'enum-order' })];
  const verdict = (cls: ChangeClass): Verdict => ({
    class: cls,
    rule: `${rule}-${rule === 'type' ? 'member' : 'value'}`,
  });
  return [
    ...added.map((value) => memberRel(at, value, { action: 'add', verdict: verdict(loosen(at.side)) })),
    ...removed.map((value) => memberRel(at, value, { action: 'remove', verdict: verdict(tighten(at.side)) })),
  ];
}

/** Add tightens, remove loosens. */
function keywordRule(at: KeywordSite, rule: string): Verdict {
  return { class: at.pair.before === undefined ? tighten(at.side) : loosen(at.side), rule };
}

function hasDefault(schema: ModelNode, name: string): boolean {
  return childOf(childOf(childOf(schema, 'properties'), name), 'default') !== undefined;
}

function partsOf(node: ModelNode | undefined): readonly ModelNode[] {
  const parts = childOf(node, 'allOf');
  return parts?.t === 'seq' || parts?.t === 'set' ? parts.items : [];
}

/**
 * Whether a schema sets a boolean flag to `true` itself, in one of its `allOf` parts or in the target of a `$ref` kept
 * with siblings, as the render bundle's allOf merge folds them into the property (a plain `$ref` is already its target
 * in the effective model).
 */
function flagged(node: ModelNode | undefined, flag: 'readOnly' | 'writeOnly'): boolean {
  const own = childOf(node, flag);
  if (own?.t === 'leaf' && own.value === true) return true;
  const target = childOf(node, '$ref');
  return partsOf(node).some((part) => flagged(part, flag)) || (target !== undefined && flagged(target, flag));
}

/**
 * A property the data never carries at this side (AD §5.2 rule 3, §14.2 step 5): `readOnly` in data the server reads,
 * `writeOnly` in data it writes. The resolved contract drops it there, so its changes are not changes of that side.
 */
function hidden(node: ModelNode | undefined, side: Side): boolean {
  return flagged(node, side === 'in' ? 'readOnly' : 'writeOnly');
}

/** The properties of a `properties` node that the data carries at this side. */
function visibleEntries(node: ModelNode | undefined, side: Side): (readonly [string, ModelNode])[] {
  return entriesOf(node).filter(([, item]) => !hidden(item, side));
}

function shown(schema: ModelNode, name: Json, side: Side): boolean {
  return !isString(name) || !hidden(childOf(childOf(schema, 'properties'), name), side);
}

/** `required`: a name added breaks writers (unless the property has a default) and helps readers; removed: the opposite. */
function required(_walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const diff = memberDiff(at);
  const added = diff.added.filter((name) => shown(at.parents.after, name, at.side));
  const removed = diff.removed.filter((name) => shown(at.parents.before, name, at.side));
  const addClass = (name: Json): ChangeClass =>
    at.side === 'out' || (isString(name) && hasDefault(at.parents.after, name)) ? NON_BREAKING : BREAKING;
  return [
    ...added.map((name) =>
      memberRel(at, name, { action: 'add', verdict: { class: addClass(name), rule: 'required' } }),
    ),
    ...removed.map((name) =>
      memberRel(at, name, { action: 'remove', verdict: { class: loosen(at.side), rule: 'required' } }),
    ),
  ];
}

function requiredNames(schema: ModelNode): Set<string> {
  return new Set(membersOf(childOf(schema, 'required')).filter(isString));
}

/**
 * Whether a schema declares a property, in its own `properties` or in the target of its `$ref`. An unresolved target
 * (a raw view or projection) or a cycle may declare it.
 */
function declares(schema: ModelNode, name: string): boolean {
  const own = childOf(childOf(schema, 'properties'), name);
  if (own !== undefined) return !isFalse(own);
  const target = childOf(schema, '$ref');
  if (target === undefined) return false;
  return target.t !== 'map' || declares(target, name);
}

/**
 * Excluding a property (`false`) the other side declares removes a field the endpoint exposed: breaking in a request
 * (its writers are rejected) and in a response (its readers lose it), AD §7.1 "removed field". Excluding a property the
 * other side never declared (a field added to a base schema and excluded from one projection) is as breaking as adding
 * an optional property, that is not at all; lifting an exclusion exposes a field, which is never breaking.
 */
function exclusion(other: ModelNode, name: string, side: Side): Verdict {
  const declared = declares(other, name) && !hidden(childOf(childOf(other, 'properties'), name), side);
  return { class: declared ? BREAKING : NON_BREAKING, rule: 'property-exclusion' };
}

const EXPOSED: Verdict = { class: NON_BREAKING, rule: 'property-exclusion' };

function propertyAdded(at: KeywordSite, name: string, node: ModelNode): Verdict {
  if (isFalse(node)) return exclusion(at.parents.before, name, at.side);
  const breaks =
    at.side === 'in' && requiredNames(at.parents.after).has(name) && childOf(node, 'default') === undefined;
  return { class: breaks ? BREAKING : NON_BREAKING, rule: 'property' };
}

/**
 * A declared property the data carries at this side is removed (or renamed, or hidden by `readOnly`/`writeOnly`):
 * breaking in a request (its writers are rejected, asd: risky) and in a response (its readers lose it), optional or
 * not, as an exclusion with `false` is (AD §7.1 "removed or renamed field"). Removing an exclusion exposes a field.
 */
function propertyRemoved(node: ModelNode): Verdict {
  return isFalse(node) ? EXPOSED : { class: BREAKING, rule: 'property' };
}

function commonNames(list: readonly string[], other: readonly string[]): string[] {
  return list.filter((name) => other.includes(name));
}

function propertyOrder(at: KeywordSite): SchemaRel[] {
  const before = visibleEntries(at.pair.before, at.side).map(([name]) => name);
  const after = visibleEntries(at.pair.after, at.side).map(([name]) => name);
  if (commonNames(before, after).join('\0') === commonNames(after, before).join('\0')) return [];
  return [
    {
      path: at.path,
      action: 'reorder',
      keyword: at.keyword,
      class: ANNOTATION,
      rule: 'properties-order',
      before,
      after,
    },
  ];
}

/** `properties`: names added or removed, common ones compared, and the order of the common names. */
function properties(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const before = new Map(visibleEntries(at.pair.before, at.side));
  const after = new Map(visibleEntries(at.pair.after, at.side));
  const out: SchemaRel[] = [];
  for (const name of sortCodePoint(new Set([...before.keys(), ...after.keys()])))
    out.push(...propertyChanges(walk, at, { name, before: before.get(name), after: after.get(name) }));
  return [...out, ...propertyOrder(at)];
}

function propertyChanges(
  walk: SchemaWalk,
  at: KeywordSite,
  entry: { readonly name: string; readonly before: ModelNode | undefined; readonly after: ModelNode | undefined },
): readonly SchemaRel[] {
  const { name, before, after } = entry;
  const path = childPointer(at.path, name);
  if (before !== undefined && after !== undefined) return pairedProperty(walk, at, { name, path, before, after });
  if (after !== undefined) return [rel(path, at.keyword, { after }, propertyAdded(at, name, after))];
  /* v8 ignore next -- a name comes from one of the two maps */
  return before === undefined ? [] : [rel(path, at.keyword, { before }, propertyRemoved(before))];
}

/** A property on both sides: a schema compared keyword by keyword, or an exclusion (`false`) added or lifted. */
function pairedProperty(
  walk: SchemaWalk,
  at: KeywordSite,
  entry: { readonly name: string; readonly path: string; readonly before: ModelNode; readonly after: ModelNode },
): readonly SchemaRel[] {
  const { name, path, before, after } = entry;
  if (isFalse(before) === isFalse(after)) return prefixed(schemaChanges(walk, { before, after }, at.side), path);
  const verdict = isFalse(after) ? exclusion(at.parents.before, name, at.side) : EXPOSED;
  return [rel(path, at.keyword, { before, after }, verdict)];
}

function optionalNode(key: 'before' | 'after', node: ModelNode | undefined): Pair {
  return node === undefined ? {} : { [key]: node };
}

/** Named schema maps (`patternProperties`, `dependentSchemas`): entries added tighten, removed loosen, common recurse. */
function schemaMap(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [rel(at.path, at.keyword, at.pair, keywordRule(at, 'dependent'))];
  const before = new Map(entriesOf(at.pair.before));
  const after = new Map(entriesOf(at.pair.after));
  return sortCodePoint(new Set([...before.keys(), ...after.keys()])).flatMap((name) => {
    const pair = { ...optionalNode('before', before.get(name)), ...optionalNode('after', after.get(name)) };
    const path = childPointer(at.path, name);
    if (pair.before !== undefined && pair.after !== undefined)
      return prefixed(schemaChanges(walk, pair, at.side), path);
    return [rel(path, at.keyword, pair, keywordRule({ ...at, pair }, 'dependent'))];
  });
}

/** `dependentRequired`: per entry like a constraint, names inside an entry like `required`. */
function dependentRequired(_walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [rel(at.path, at.keyword, at.pair, keywordRule(at, 'dependent'))];
  const before = new Map(entriesOf(at.pair.before));
  const after = new Map(entriesOf(at.pair.after));
  return sortCodePoint(new Set([...before.keys(), ...after.keys()])).flatMap((name) => {
    const pair = { ...optionalNode('before', before.get(name)), ...optionalNode('after', after.get(name)) };
    const site = { ...at, pair, path: childPointer(at.path, name) };
    if (pair.before !== undefined && pair.after !== undefined && pair.before.hash === pair.after.hash) return [];
    if (pair.before === undefined || pair.after === undefined)
      return [rel(site.path, at.keyword, pair, keywordRule(site, 'dependent'))];
    const { added, removed } = memberDiff(site);
    return [
      ...added.map((value) =>
        memberRel(site, value, { action: 'add', verdict: { class: tighten(at.side), rule: 'dependent' } }),
      ),
      ...removed.map((value) =>
        memberRel(site, value, { action: 'remove', verdict: { class: loosen(at.side), rule: 'dependent' } }),
      ),
    ];
  });
}

function itemsOf(node: ModelNode | undefined): readonly ModelNode[] {
  return node?.t === 'seq' ? node.items : [];
}

/** `oneOf`, `anyOf`, `allOf`: identical members match; the others pair in order and recurse; the rest are added or removed. */
function composition(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const rule = at.keyword === 'allOf' ? 'all-of-member' : 'composition-member';
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [rel(at.path, at.keyword, at.pair, keywordRule(at, rule))];
  const before = itemsOf(at.pair.before);
  const after = itemsOf(at.pair.after);
  const afterHashes = new Set(after.map((item) => item.hash));
  const beforeHashes = new Set(before.map((item) => item.hash));
  const onlyBefore = before.filter((item) => !afterHashes.has(item.hash));
  const onlyAfter = after.filter((item) => !beforeHashes.has(item.hash));
  if (onlyBefore.length === 0 && onlyAfter.length === 0)
    return [rel(at.path, at.keyword, at.pair, { class: ANNOTATION, rule })];
  const paired = Math.min(onlyBefore.length, onlyAfter.length);
  const member = (item: ModelNode, list: readonly ModelNode[]) => childPointer(at.path, list.indexOf(item));
  const adds = at.keyword === 'allOf' ? tighten(at.side) : loosen(at.side);
  const removes = at.keyword === 'allOf' ? loosen(at.side) : tighten(at.side);
  return [
    ...onlyBefore.slice(0, paired).flatMap((item, index) => {
      const pair = { before: item, ...optionalNode('after', onlyAfter[index]) };
      return prefixed(schemaChanges(walk, pair, at.side), member(item, before));
    }),
    ...onlyAfter
      .slice(paired)
      .map((item) => rel(member(item, after), at.keyword, { after: item }, { class: adds, rule })),
    ...onlyBefore
      .slice(paired)
      .map((item) => rel(member(item, before), at.keyword, { before: item }, { class: removes, rule })),
  ];
}

/** Index of the `oneOf`/`anyOf` member of `parent` with `hash`, as `<keyword>/<index>`. */
function memberSlot(parent: ModelNode, hash: string): string | undefined {
  for (const [keyword, node] of entriesOf(parent)) {
    if (keyword !== 'oneOf' && keyword !== 'anyOf') continue;
    const index = itemsOf(node).findIndex((item) => item.hash === hash);
    if (index >= 0) return `${keyword}/${index}`;
  }
  return undefined;
}

/** A mapping value whose target is the same `oneOf`/`anyOf` member on both sides: its change is classified there. */
function sameMember(at: KeywordSite, pair: { before: ModelNode; after: ModelNode }): boolean {
  const slot = memberSlot(at.parents.before, pair.before.hash);
  return slot !== undefined && slot === memberSlot(at.parents.after, pair.after.hash);
}

/**
 * Whether a mapping value names the same schema on both sides: the same member of the reference cycle being compared,
 * or the same source schema (its pointer in the document; identical schemas share a node, so a target whose content
 * equals another schema's may read as a retarget, which classifies conservatively).
 */
function sameTarget(walk: SchemaWalk, pair: { before: ModelNode; after: ModelNode }): boolean {
  const { before, after } = pair;
  if (before.t === 'cycle' || after.t === 'cycle')
    return before.t === 'cycle' && after.t === 'cycle' && walk.cycle?.map.get(before.n) === after.n;
  return before.src === after.src;
}

type MappingChange = 'moved' | 'member' | 'target';

/** How one mapping value changed: retargeted (or added, removed), its composition member changed, or its target did. */
function mappingChange(walk: SchemaWalk, at: KeywordSite, pair: Pair): MappingChange | undefined {
  const { before, after } = pair;
  if (before === undefined || after === undefined) return 'moved';
  if (before.hash === after.hash) return undefined;
  if (sameMember(at, { before, after })) return 'member';
  return sameTarget(walk, { before, after }) ? 'target' : 'moved';
}

/**
 * `discriminator`: the property name, the mapping keys and a value retargeted to another schema are the keyword's own
 * change (breaking). A mapped schema that is still the same composition member is classified under `oneOf`/`anyOf`,
 * where the edit is; a mapped schema outside the composition (the `allOf` inheritance pattern, a mapping to a schema no
 * member names) is classified by position under the mapping value, like any schema the data can take.
 */
function discriminator(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  if (at.pair.before === undefined || at.pair.after === undefined) return wholeKeyword(walk, at);
  const left = new Map(entriesOf(at.pair.before));
  const right = new Map(entriesOf(at.pair.after));
  const keys = new Set([...left.keys(), ...right.keys()]);
  const own = [...keys].some((key) => key !== 'mapping' && left.get(key)?.hash !== right.get(key)?.hash);
  const before = new Map(entriesOf(left.get('mapping')));
  const after = new Map(entriesOf(right.get('mapping')));
  const changes = sortCodePoint(new Set([...before.keys(), ...after.keys()])).map((name) => {
    const pair = { ...optionalNode('before', before.get(name)), ...optionalNode('after', after.get(name)) };
    return { name, pair, change: mappingChange(walk, at, pair) };
  });
  if (own || changes.some((item) => item.change === 'moved')) return wholeKeyword(walk, at);
  return changes
    .filter((item) => item.change === 'target')
    .flatMap((item) =>
      prefixed(schemaChanges(walk, item.pair, at.side), childPointer(childPointer(at.path, 'mapping'), item.name)),
    );
}

/** `prefixItems`: positions compared; a position added or removed changes the tuple. */
function prefixItems(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const before = itemsOf(at.pair.before);
  const after = itemsOf(at.pair.after);
  const length = Math.max(before.length, after.length);
  return Array.from({ length }, (_, index) => index).flatMap((index) => {
    const pair = { ...optionalNode('before', before[index]), ...optionalNode('after', after[index]) };
    const path = childPointer(at.path, index);
    if (pair.before !== undefined && pair.after !== undefined)
      return prefixed(schemaChanges(walk, pair, at.side), path);
    return [rel(path, at.keyword, pair, { class: tighten(at.side), rule: 'prefix-items' })];
  });
}

/** Schema-valued keywords: added tightens, removed loosens, replaced recurses. */
function schemaValued(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const { before, after } = at.pair;
  if (before === undefined || after === undefined)
    return [rel(at.path, at.keyword, at.pair, keywordRule(at, 'schema-keyword'))];
  return prefixed(schemaChanges(walk, { before, after }, at.side), at.path);
}

/** `not`: the inner schema's changes have the opposite effect. */
function not(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  const { before, after } = at.pair;
  if (before === undefined || after === undefined)
    return [rel(at.path, at.keyword, at.pair, keywordRule(at, 'constraint'))];
  return prefixed(schemaChanges(walk, { before, after }, invertSide(at.side)), at.path);
}

const SCHEMA_VALUED = [
  'items',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'contains',
  'propertyNames',
  'contentSchema',
  '$ref',
];

const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ['type', valueSet],
  ['enum', valueSet],
  ['required', required],
  ['properties', properties],
  ['patternProperties', schemaMap],
  ['dependentSchemas', schemaMap],
  ['dependentRequired', dependentRequired],
  ['oneOf', composition],
  ['anyOf', composition],
  ['allOf', composition],
  ['prefixItems', prefixItems],
  ['not', not],
  ['discriminator', discriminator],
  ...SCHEMA_VALUED.map((keyword): [string, Handler] => [keyword, schemaValued]),
]);

function keywordChanges(walk: SchemaWalk, before: ModelNode, after: ModelNode, side: Side): SchemaRel[] {
  const left = new Map(entriesOf(before));
  const right = new Map(entriesOf(after));
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort(codePointCompare);
  return keys.flatMap((keyword) => {
    const pair = { ...optionalNode('before', left.get(keyword)), ...optionalNode('after', right.get(keyword)) };
    if (pair.before?.hash === pair.after?.hash) return [];
    const handler = keyword.startsWith('x-') ? wholeKeyword : (HANDLERS.get(keyword) ?? wholeKeyword);
    return handler(walk, { keyword, path: childPointer('', keyword), side, pair, parents: { before, after } });
  });
}

function uncachedChanges(walk: SchemaWalk, before: ModelNode, after: ModelNode, side: Side): SchemaRel[] {
  if (before.scc !== undefined && after.scc !== undefined) return cycleChanges(walk, before, after, side);
  if (before.t === 'cycle' || after.t === 'cycle') return cycleTarget(walk, before, after);
  if (isKeywordMap(before) && isKeywordMap(after)) return keywordChanges(walk, before, after, side);
  return [rel('', 'schema', { before, after }, shapeVerdict(before, after, side))];
}

/** The classified changes between two schema nodes for data on `side`; paths are relative to the schema. */
export function schemaChanges(walk: SchemaWalk, pair: Pair, side: Side): readonly SchemaRel[] {
  const { before, after } = pair;
  if (before === undefined || after === undefined || before.hash === after.hash) return [];
  const key = `${before.hash}|${after.hash}|${side}|${walk.cycle?.key ?? ''}`;
  const hit = walk.memo.get(key);
  if (hit !== undefined) return hit;
  const out = uncachedChanges(walk, before, after, side);
  walk.memo.set(key, out);
  return out;
}
