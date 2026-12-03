/**
 * Schema classification over effective-model nodes (AD §16.3): two schema nodes are walked in parallel, descending only
 * where hashes differ; every differing keyword gets a verdict from the rules of api-smart-diff 2.0.2
 * (`classifyRules.ts`, `classifyKeywords.ts`) for the lens the schema is read through. Results are memoized per node
 * pair, lens and cycle pairing, so a schema shared by many operations is compared once. Reference cycles are compared
 * member by member, paired as the equality gate pairs them; a `$cycle` leaf is equal to its paired member's.
 */
import { childPointer, codePointCompare } from '../util/index.ts';
import { pairCycleMembers } from './difference.ts';
import { childOf, type ModelNode } from './node.ts';
import { ANNOTATION, BREAKING, NON_BREAKING, fixed, isDefaultValued, type RuleSpec } from './classifyRules.ts';
import {
  combinerSwap,
  composition,
  dependentRequired,
  enumKeyword,
  items,
  not,
  permissive,
  prefixItems,
  properties,
  required,
  schemaMap,
  schemaValued,
  shapeVerdict,
  typeKeyword,
  wholeKeyword,
  type Handler,
} from './classifyKeywords.ts';
import {
  entriesOf,
  isMap,
  itemsOf,
  lensKey,
  nested,
  pairAt,
  prefixed,
  rel,
  ruleRel,
  unionKeys,
  valueOf,
  type KeywordSite,
  type Lens,
  type Pair,
  type SchemaRel,
  type SchemaWalk,
} from './classifyWalk.ts';

export { lensOf, newSchemaWalk, type Lens, type SchemaRel, type SchemaWalk } from './classifyWalk.ts';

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
function cycleChanges(walk: SchemaWalk, pair: { before: ModelNode; after: ModelNode }, lens: Lens): SchemaRel[] {
  const { before, after } = pair;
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
    else out.push(...prefixed(schemaChanges(walk, { before: member, after: other }, lens), path));
  });
  right.members.forEach((member, index) => {
    if (!seen.has(index))
      out.push(rel(memberPath(member, index), '$ref', { after: member }, { class: BREAKING, rule: 'cycle-member' }));
  });
  walk.cycle = saved;
  return out;
}

// ---- discriminator ------------------------------------------------------------------------------------------------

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

/** `discriminator.propertyName`, `discriminator.mapping` and its values (asd `openapi3.schema.ts`, non-directional). */
const PROPERTY_NAME: RuleSpec = fixed('discriminator', [BREAKING, NON_BREAKING, BREAKING]);
const MAPPING: RuleSpec = fixed('discriminator', [NON_BREAKING, BREAKING, BREAKING]);

/** One mapping value: added, removed, retargeted, its composition member changed (nothing here) or its target did. */
function mappingValue(walk: SchemaWalk, at: KeywordSite, entry: { name: string; pair: Pair }): readonly SchemaRel[] {
  const { before, after } = entry.pair;
  const path = childPointer(childPointer(at.path, 'mapping'), entry.name);
  const site = { ...at, path };
  if (before === undefined || after === undefined) return [ruleRel(site, MAPPING, entry.pair)];
  if (sameMember(at, { before, after })) return [];
  if (!sameTarget(walk, { before, after })) return [ruleRel(site, MAPPING, entry.pair)];
  return prefixed(schemaChanges(walk, { before, after }, nested(at.lens)), path);
}

function discriminatorField(
  walk: SchemaWalk,
  at: KeywordSite,
  entry: { key: string; pair: Pair },
): readonly SchemaRel[] {
  const { key, pair } = entry;
  const site = { ...at, path: childPointer(at.path, key), keyword: key.startsWith('x-') ? key : at.keyword };
  if (key === 'propertyName') return [ruleRel(site, PROPERTY_NAME, pair)];
  if (key.startsWith('x-')) return [rel(site.path, key, pair, { class: ANNOTATION, rule: 'annotation' })];
  if (key !== 'mapping' || pair.before === undefined || pair.after === undefined) return [ruleRel(site, MAPPING, pair)];
  const before = new Map(entriesOf(pair.before));
  const after = new Map(entriesOf(pair.after));
  return unionKeys(before, after)
    .map((name) => ({ name, pair: pairAt(before, after, name) }))
    .filter((item) => item.pair.before?.hash !== item.pair.after?.hash)
    .flatMap((item) => mappingValue(walk, at, item));
}

/**
 * `discriminator` (asd): added or removed is non-breaking, its property name changed breaks, a mapping value added is
 * non-breaking, removed or retargeted to another schema breaking. A mapped schema that is still the same composition
 * member is classified under `oneOf`/`anyOf`, where the edit is; a mapped schema outside the composition (the `allOf`
 * inheritance pattern) is classified by position under the mapping value.
 */
function discriminator(walk: SchemaWalk, at: KeywordSite): SchemaRel[] {
  if (at.pair.before === undefined || at.pair.after === undefined) return wholeKeyword(at);
  const left = new Map(entriesOf(at.pair.before));
  const right = new Map(entriesOf(at.pair.after));
  return unionKeys(left, right)
    .map((key) => ({ key, pair: pairAt(left, right, key) }))
    .filter((item) => item.pair.before?.hash !== item.pair.after?.hash)
    .flatMap((item) => discriminatorField(walk, at, item));
}

// ---- keyword table ------------------------------------------------------------------------------------------------

const SCHEMA_VALUED = ['contains', 'propertyNames', 'contentSchema', 'then', 'else', '$ref'];
const PERMISSIVE = ['additionalProperties', 'unevaluatedProperties', 'additionalItems', 'unevaluatedItems'];

const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ['type', typeKeyword],
  ['enum', enumKeyword],
  ['required', required],
  ['properties', properties],
  ['patternProperties', schemaMap],
  ['dependentSchemas', schemaMap],
  ['dependentRequired', dependentRequired],
  ['oneOf', composition],
  ['anyOf', composition],
  ['allOf', composition],
  ['prefixItems', prefixItems],
  ['items', items],
  ['not', not],
  ...SCHEMA_VALUED.map((keyword): [string, Handler] => [keyword, schemaValued]),
  ...PERMISSIVE.map((keyword): [string, Handler] => [keyword, permissive]),
]);

/** A keyword on one side only that carries its default value is no change (asd `withoutDefaultValues`). */
function inert(pair: Pair, keyword: string): boolean {
  const only = pair.before === undefined ? pair.after : pair.after === undefined ? pair.before : undefined;
  const value = valueOf(only);
  return value !== undefined && isDefaultValued(keyword, value);
}

/** `oneOf` on one side and `anyOf` on the other with the same branches: one change of the combiner. */
function combinerSwapOf(before: ModelNode, after: ModelNode, lens: Lens): SchemaRel | undefined {
  const [from, to] = childOf(before, 'oneOf') !== undefined ? ['oneOf', 'anyOf'] : ['anyOf', 'oneOf'];
  const left = childOf(before, from);
  const right = childOf(after, to);
  if (
    left === undefined ||
    right === undefined ||
    childOf(before, to) !== undefined ||
    childOf(after, from) !== undefined
  )
    return undefined;
  if (left.hash !== right.hash) return undefined;
  const verdict = combinerSwap(lens, { from, branches: itemsOf(left) });
  return rel(childPointer('', from), to, { before: left, after: right }, verdict);
}

/** The same value on both sides, or a default value on one side only. */
function unchanged(pair: Pair, keyword: string): boolean {
  return pair.before?.hash === pair.after?.hash || inert(pair, keyword);
}

function handlerOf(walk: SchemaWalk, keyword: string): Handler {
  if (keyword === 'discriminator') return (site) => discriminator(walk, site);
  if (keyword.startsWith('x-')) return wholeKeyword;
  return HANDLERS.get(keyword) ?? wholeKeyword;
}

function keywordChanges(walk: SchemaWalk, pair: { before: ModelNode; after: ModelNode }, lens: Lens): SchemaRel[] {
  const { before, after } = pair;
  const swapped = combinerSwapOf(before, after, lens);
  const left = new Map(entriesOf(before));
  const right = new Map(entriesOf(after));
  const skip = new Set(swapped === undefined ? [] : ['oneOf', 'anyOf']);
  const recurse = (inner: Pair, inside: Lens): readonly SchemaRel[] => schemaChanges(walk, inner, inside);
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort(codePointCompare);
  const changes = keys.flatMap((keyword) => {
    const at = pairAt(left, right, keyword);
    if (skip.has(keyword) || unchanged(at, keyword)) return [];
    const site: KeywordSite = { keyword, path: childPointer('', keyword), lens, pair: at, parents: pair, recurse };
    return handlerOf(walk, keyword)(site);
  });
  return swapped === undefined ? changes : [swapped, ...changes];
}

function uncachedChanges(walk: SchemaWalk, pair: { before: ModelNode; after: ModelNode }, lens: Lens): SchemaRel[] {
  const { before, after } = pair;
  if (before.scc !== undefined && after.scc !== undefined) return cycleChanges(walk, pair, lens);
  if (before.t === 'cycle' || after.t === 'cycle') return cycleTarget(walk, before, after);
  if (isMap(before) && isMap(after)) return keywordChanges(walk, pair, lens);
  return [rel('', 'schema', pair, shapeVerdict(before, after, lens))];
}

/** The classified changes between two schema nodes read through `lens`; paths are relative to the schema. */
export function schemaChanges(walk: SchemaWalk, pair: Pair, lens: Lens): readonly SchemaRel[] {
  const { before, after } = pair;
  if (before === undefined || after === undefined || before.hash === after.hash) return [];
  const key = `${before.hash}|${after.hash}|${lensKey(lens)}|${walk.cycle?.key ?? ''}`;
  const hit = walk.memo.get(key);
  if (hit !== undefined) return hit;
  const out = uncachedChanges(walk, { before, after }, lens);
  walk.memo.set(key, out);
  return out;
}
