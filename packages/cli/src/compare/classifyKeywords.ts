/**
 * Keyword handlers of the schema walk (AD §16.3): the keywords that are not compared as a whole value, with the rules
 * of api-smart-diff 2.0.2 (`jsonSchema.classify.ts`, `openapi3.schema.ts`): `type`, `enum`, `required`, `properties`,
 * named schema maps, compositions, tuples, `items`, the permissiveness keywords, `not` and `discriminator`, and the
 * shape rule for a schema replaced by `true`, `false` or a value of another kind.
 */
import { childPointer, getProp, isJsonObject, isString, type Json } from '../util/index.ts';
import { stripVersionFragment } from '../revision/index.ts';
import { childOf, type ModelNode } from './node.ts';
import {
  ANNOTATION,
  BREAKING,
  NON_BREAKING,
  RISKY,
  directional,
  invertSide,
  keywordVerdict,
  loosen,
  sided,
  swap,
  tighten,
  verdictOf,
  type RuleSpec,
  type Side,
  type Verdict,
} from './classifyRules.ts';
import type { ChangeClass } from './classifyTypes.ts';
import {
  entriesOf,
  isFalse,
  isMap,
  isTrue,
  itemsOf,
  keywordChange,
  memberDiff,
  memberRel,
  membersOf,
  nested,
  optionalNode,
  pairAt,
  prefixed,
  rel,
  requiredNames,
  ruleRel,
  unionKeys,
  type KeywordSite,
  type Lens,
  type SchemaItem,
  type SchemaRel,
} from './classifyWalk.ts';

export type Handler = (at: KeywordSite) => readonly SchemaItem[];

const B = BREAKING;
const N = NON_BREAKING;
const A = ANNOTATION;

/** Risky inside a negation is breaking (asd `riskyClassifier`). */
function finish(value: ChangeClass, lens: Lens): ChangeClass {
  return value === RISKY && lens.negated ? B : value;
}

function verdict(value: ChangeClass, rule: string, lens: Lens): Verdict {
  return { class: finish(value, lens), rule };
}

/** Add tightens, remove loosens. */
function presence(at: KeywordSite, rule: string): Verdict {
  return { class: at.pair.before === undefined ? tighten(at.lens.side) : loosen(at.lens.side), rule };
}

/** The whole keyword by its rule (`classifyRules.ts`). */
export function wholeKeyword(at: KeywordSite): SchemaRel[] {
  return [rel(at.path, at.keyword, at.pair, keywordVerdict(keywordChange(at)))];
}

/** A value that is not a JSON Schema keyword map: references, `true`/`false`, other kinds. */
function unresolvedRef(node: ModelNode): string | undefined {
  const ref = node.t === 'leaf' && isJsonObject(node.value) ? getProp(node.value, '$unresolved') : undefined;
  return isString(ref) ? ref : undefined;
}

/**
 * Two nodes that are not both keyword maps (asd `booleanSchemaClassifyRule`): a schema becoming `false` breaks
 * writers, becoming `true` breaks readers; in a response a body root becoming unsatisfiable breaks the server's
 * contract while a subschema becoming `false` reads like a removed optional value. References to model files stay
 * unresolved: the same file at another version is a `reference-move` (annotation), another file `reference`.
 */
export function shapeVerdict(before: ModelNode, after: ModelNode, lens: Lens): Verdict {
  const from = unresolvedRef(before);
  const to = unresolvedRef(after);
  if (from !== undefined && to !== undefined) {
    const moved = stripVersionFragment(from) === stripVersionFragment(to);
    return moved ? { class: A, rule: 'reference-move' } : { class: B, rule: 'reference' };
  }
  return {
    class: lens.side === 'in' ? shapeIn(before, after) : shapeOut(before, after, lens.root),
    rule: 'schema-shape',
  };
}

/** A schema becoming `false` rejects every writer; one leaving `{}` (the model's `true`) rejects some. */
function shapeIn(before: ModelNode, after: ModelNode): ChangeClass {
  return isFalse(after) || isTrue(before) ? B : N;
}

/**
 * A body root becoming `false` breaks the server's contract, a subschema becoming `false` reads like a removed optional
 * value; a schema leaving `{}` gives readers a guarantee, any other replacement may hand them values they never saw.
 */
function shapeOut(before: ModelNode, after: ModelNode, root: boolean): ChangeClass {
  if (isFalse(after)) return root ? B : N;
  return isTrue(before) || root ? N : B;
}

// ---- type ---------------------------------------------------------------------------------------------------------

const TYPE_KEYWORD: RuleSpec = sided(
  'type-keyword',
  [B, N, ({ before, after }) => (before === 'integer' && after === 'number' ? N : B)],
  [N, B, ({ before, after }) => (before === 'number' && after === 'integer' ? N : B)],
);

/** A type member added or removed: `integer` next to `number` changes nothing. */
function typeMember(at: KeywordSite, value: Json, action: 'add' | 'remove'): SchemaRel {
  const lists = [...membersOf(at.pair.before), ...membersOf(at.pair.after)];
  const underNumber = value === 'integer' && lists.includes('number');
  const cls = action === 'add' ? loosen(at.lens.side) : tighten(at.lens.side);
  return memberRel(at, value, { action, verdict: { class: underNumber ? A : cls, rule: 'type-member' } });
}

/** `type`: one type replaced by another is the keyword's change; lists change member by member. */
export function typeKeyword(at: KeywordSite): SchemaRel[] {
  if (at.pair.before === undefined || at.pair.after === undefined) return [ruleRel(at, TYPE_KEYWORD)];
  const before = membersOf(at.pair.before);
  const after = membersOf(at.pair.after);
  const [from] = before;
  const [to] = after;
  if (before.length === 1 && after.length === 1 && from !== undefined && to !== undefined)
    return [
      rel(at.path, at.keyword, at.pair, verdictOf(TYPE_KEYWORD, { ...keywordChange(at), before: from, after: to })),
    ];
  const { added, removed } = memberDiff(at.pair);
  return [
    ...added.map((value) => typeMember(at, value, 'add')),
    ...removed.map((value) => typeMember(at, value, 'remove')),
  ];
}

// ---- enum ---------------------------------------------------------------------------------------------------------

/** `enum` added (the schema became an enum) or removed (a response can return any value of the type: risky). */
const ENUM_KEYWORD: RuleSpec = sided('enum-keyword', [B, N, B], [N, RISKY, B]);

/**
 * `enum` values: a new value widens a request; in a response a new value can surprise a client with an exhaustive
 * switch (risky), and dropping the last value leaves none to rely on.
 */
export function enumKeyword(at: KeywordSite): SchemaRel[] {
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [
      rel(
        at.path,
        at.keyword,
        at.pair,
        verdict(verdictOf(ENUM_KEYWORD, keywordChange(at)).class, 'enum-keyword', at.lens),
      ),
    ];
  const { added, removed } = memberDiff(at.pair);
  if (added.length === 0 && removed.length === 0)
    return [rel(at.path, at.keyword, at.pair, { class: A, rule: 'enum-order' })];
  const { addClass, removeClass } = enumValueClasses(at);
  return [
    ...added.map((value) => memberRel(at, value, { action: 'add', verdict: verdict(addClass, 'enum-value', at.lens) })),
    ...removed.map((value) =>
      memberRel(at, value, { action: 'remove', verdict: verdict(removeClass, 'enum-value', at.lens) }),
    ),
  ];
}

/** The classes of an enum value added and removed at the site's side. */
function enumValueClasses(at: KeywordSite): { addClass: ChangeClass; removeClass: ChangeClass } {
  if (at.lens.side === 'in') return { addClass: N, removeClass: B };
  const beforeEmpty = membersOf(at.pair.before).length === 0;
  const afterEmpty = membersOf(at.pair.after).length === 0;
  return { addClass: beforeEmpty ? N : RISKY, removeClass: afterEmpty ? RISKY : N };
}

// ---- readOnly / writeOnly -----------------------------------------------------------------------------------------

function partsOf(node: ModelNode | undefined): readonly ModelNode[] {
  const parts = childOf(node, 'allOf');
  return parts?.t === 'seq' || parts?.t === 'set' ? parts.items : [];
}

/**
 * Whether a schema sets a boolean flag to `true` itself, in one of its `allOf` parts or in the target of a `$ref` kept
 * with siblings, as the render bundle's allOf merge folds them into the property.
 */
function flagged(node: ModelNode | undefined, flag: 'readOnly' | 'writeOnly'): boolean {
  const own = childOf(node, flag);
  if (own?.t === 'leaf' && own.value === true) return true;
  const target = childOf(node, '$ref');
  return partsOf(node).some((part) => flagged(part, flag)) || (target !== undefined && flagged(target, flag));
}

/** A property the data never carries at this side: `readOnly` in data the server reads, `writeOnly` in data it writes. */
export function hidden(node: ModelNode | undefined, side: Side): boolean {
  return flagged(node, side === 'in' ? 'readOnly' : 'writeOnly');
}

/** A required name the render bundle keeps at this side: its property is neither hidden there nor excluded. */
function shown(schema: ModelNode, name: Json, side: Side): boolean {
  if (!isString(name)) return true;
  const property = childOf(childOf(schema, 'properties'), name);
  return !isFalse(property) && !hidden(property, side);
}

// ---- required -----------------------------------------------------------------------------------------------------

function propertyOf(schema: ModelNode | undefined, name: string): ModelNode | undefined {
  return childOf(childOf(schema, 'properties'), name);
}

function hasDefault(schema: ModelNode, name: Json): boolean {
  return isString(name) && childOf(propertyOf(schema, name), 'default') !== undefined;
}

/** A required name removed from a response: risky while the property stays, breaking when it goes with it. */
function keepsProperty(at: KeywordSite, name: Json): boolean {
  const property = isString(name) ? propertyOf(at.parents.after, name) : undefined;
  return property !== undefined && !isFalse(property);
}

/** `required` names (and `dependentRequired` names): writers must now send it, readers may now miss it. */
function requiredNamesChange(at: KeywordSite, rule: string): SchemaRel[] {
  const diff = memberDiff(at.pair);
  const side = at.lens.side;
  const added = diff.added.filter((name) => shown(at.parents.after, name, side));
  const removed = diff.removed.filter((name) => shown(at.parents.before, name, side));
  const addClass = (name: Json): ChangeClass => (side === 'out' || hasDefault(at.parents.after, name) ? N : B);
  const removeClass = (name: Json): ChangeClass => (side === 'in' ? N : keepsProperty(at, name) ? RISKY : B);
  return [
    ...added.map((name) => memberRel(at, name, { action: 'add', verdict: verdict(addClass(name), rule, at.lens) })),
    ...removed.map((name) =>
      memberRel(at, name, { action: 'remove', verdict: verdict(removeClass(name), rule, at.lens) }),
    ),
  ];
}

export function required(at: KeywordSite): SchemaRel[] {
  return requiredNamesChange(at, 'required');
}

// ---- properties ---------------------------------------------------------------------------------------------------

const ANNOTATION_ONLY: ReadonlySet<string> = new Set([
  'title',
  'description',
  'default',
  'examples',
  'example',
  'deprecated',
  'readOnly',
  'writeOnly',
  '$comment',
  '$id',
  '$schema',
  '$anchor',
  'externalDocs',
  'xml',
  'contentMediaType',
  'contentEncoding',
  'format',
]);

/** asd `acceptsEverything`, as far as cheaply provable: `true`, `{}`, a schema of annotations only. */
export function acceptsEverything(node: ModelNode): boolean {
  if (isTrue(node)) return true;
  return isMap(node) && entriesOf(node).every(([key]) => ANNOTATION_ONLY.has(key) || key.startsWith('x-'));
}

function typeList(node: ModelNode): string[] | undefined {
  const type = childOf(node, 'type');
  if (type === undefined) return undefined;
  const list = membersOf(type);
  return list.every(isString) ? list : undefined;
}

function covers(types: readonly string[], type: string): boolean {
  return types.includes(type) || (type === 'integer' && types.includes('number'));
}

function onlyType(node: ModelNode): boolean {
  return isMap(node) && entriesOf(node).every(([key]) => key === 'type' || ANNOTATION_ONLY.has(key));
}

type Relation = 'equivalent' | 'narrower' | 'wider' | 'unknown';

/** The type lists of two schemas that say nothing but their types. */
function typeOnly(node: ModelNode): string[] | undefined {
  return onlyType(node) ? typeList(node) : undefined;
}

function typeRelation(a: ModelNode, b: ModelNode): Relation {
  const ta = typeOnly(a);
  const tb = typeOnly(b);
  if (ta === undefined || tb === undefined) return 'unknown';
  const aInB = ta.every((type) => covers(tb, type));
  const bInA = tb.every((type) => covers(ta, type));
  return containment(aInB, bInA);
}

function containment(aInB: boolean, bInA: boolean): Relation {
  if (aInB) return bInA ? 'equivalent' : 'narrower';
  return bInA ? 'wider' : 'unknown';
}

/** asd `schemaRelation`: how the values `a` admits relate to those of `b`, as far as cheaply provable. */
export function schemaRelation(a: ModelNode, b: ModelNode): Relation {
  if (a.hash === b.hash || (acceptsEverything(a) && acceptsEverything(b))) return 'equivalent';
  if (isFalse(a) || acceptsEverything(b)) return 'narrower';
  if (isFalse(b) || acceptsEverything(a)) return 'wider';
  return typeRelation(a, b);
}

/** The `additionalProperties` that decided about an undeclared name: `false` or a schema with keywords. */
function governing(schema: ModelNode): ModelNode | undefined {
  const additional = childOf(schema, 'additionalProperties');
  if (additional === undefined) return undefined;
  return isFalse(additional) || (isMap(additional) && entriesOf(additional).length > 0) ? additional : undefined;
}

/** A property added or removed where `additionalProperties` decided about the name before or after (asd). */
function againstGoverning(declared: ModelNode, other: ModelNode, added: boolean, side: Side): ChangeClass | undefined {
  const rule = governing(other);
  if (rule === undefined) return undefined;
  const relation = schemaRelation(declared, rule);
  if (relation === 'equivalent') return A;
  if (!added) return undefined;
  if (relation === 'wider') return side === 'out' ? B : N;
  if (relation === 'narrower') return side === 'out' ? N : B;
  return B;
}

function isObjectSchema(schema: ModelNode): boolean {
  const types = typeList(schema);
  return types === undefined || types.includes('object');
}

/** A property added: breaking for writers when it is required without a default. */
function propertyAdded(at: KeywordSite, name: string, node: ModelNode): ChangeClass {
  const side = at.lens.side;
  const governed = againstGoverning(node, at.parents.before, true, side);
  if (governed !== undefined) return governed;
  if (side === 'out') return N;
  return requiredNames(at.parents.after).has(name) && childOf(node, 'default') === undefined ? B : N;
}

/**
 * A property removed: risky for writers (asd: a client may still send it), breaking for readers when it was required;
 * a property of a schema that is not an object changes nothing.
 */
function propertyRemoved(at: KeywordSite, name: string, node: ModelNode): ChangeClass {
  const side = at.lens.side;
  const governed = againstGoverning(node, at.parents.after, false, side);
  if (governed !== undefined) return governed;
  if (side === 'out') return requiredNames(at.parents.before).has(name) ? B : N;
  return finish(isObjectSchema(at.parents.after) ? RISKY : N, at.lens);
}

/**
 * A property that the data stops or starts carrying at this side (it became `readOnly` in a request or `writeOnly` in a
 * response, or stopped being so): the flag's rule (asd `readOnly`, `writeOnly`).
 */
function visibility(at: KeywordSite, name: string, becameHidden: boolean): Verdict {
  if (!becameHidden) return { class: N, rule: at.lens.side === 'in' ? 'read-only' : 'write-only' };
  if (at.lens.side === 'in') return { class: B, rule: 'read-only' };
  return { class: requiredNames(at.parents.after).has(name) ? B : N, rule: 'write-only' };
}

/**
 * How the data at this side carries a property: `present`, `hidden` (`readOnly` in a request, `writeOnly` in a
 * response: the render bundle drops it there), `excluded` (`false`: the render bundle drops it everywhere, AD §5.3) or
 * `absent`.
 */
type Presence = 'present' | 'hidden' | 'excluded' | 'absent';

function presenceOf(node: ModelNode | undefined, side: Side): Presence {
  if (node === undefined) return 'absent';
  if (isFalse(node)) return 'excluded';
  return hidden(node, side) ? 'hidden' : 'present';
}

interface PropertyEntry {
  readonly name: string;
  readonly before: ModelNode | undefined;
  readonly after: ModelNode | undefined;
}

/**
 * A property compared at this side as the render bundle publishes it: an exclusion (`false`) is the removal of the
 * property, an exclusion lifted its addition; an exclusion of a name the other side never declared changes nothing
 * the data carries (non-breaking). Properties hidden at this side are not compared.
 */
function propertyChanges(at: KeywordSite, entry: PropertyEntry): readonly SchemaItem[] {
  const { name, before, after } = entry;
  if (before?.hash === after?.hash) return [];
  const path = childPointer(at.path, name);
  const shownBefore = shownNode(before, at.lens.side);
  const shownAfter = shownNode(after, at.lens.side);
  if (shownBefore !== undefined && shownAfter !== undefined)
    return prefixed(
      at.recurse(
        { before: shownBefore, after: shownAfter },
        nested(at.lens, requiredNames(at.parents.after).has(name)),
      ),
      path,
    );
  const found = visibilityChange(at, entry) ?? oneSided(at, entry);
  const pair = { ...optionalNode('before', before), ...optionalNode('after', after) };
  return found === undefined ? [] : [rel(path, at.keyword, pair, found)];
}

/** The node when the data at this side carries the property. */
function shownNode(node: ModelNode | undefined, side: Side): ModelNode | undefined {
  return presenceOf(node, side) === 'present' ? node : undefined;
}

/** A property on both sides that became hidden at this side or stopped being so. */
function visibilityChange(at: KeywordSite, entry: PropertyEntry): Verdict | undefined {
  const move = `${presenceOf(entry.before, at.lens.side)}/${presenceOf(entry.after, at.lens.side)}`;
  if (move === 'hidden/present') return visibility(at, entry.name, false);
  return move === 'present/hidden' ? visibility(at, entry.name, true) : undefined;
}

/** A property the data carries at one side only: added, removed, or an exclusion of a name never declared. */
function oneSided(at: KeywordSite, entry: PropertyEntry): Verdict | undefined {
  const { name, before, after } = entry;
  const side = at.lens.side;
  const rule =
    presenceOf(before, side) === 'excluded' || presenceOf(after, side) === 'excluded'
      ? 'property-exclusion'
      : 'property';
  const shownBefore = shownNode(before, side);
  if (shownBefore !== undefined) return { class: propertyRemoved(at, name, shownBefore), rule };
  const shownAfter = shownNode(after, side);
  if (shownAfter !== undefined) return { class: propertyAdded(at, name, shownAfter), rule };
  return rule === 'property-exclusion' ? exclusionOnly(at, entry) : undefined;
}

/**
 * An exclusion of a name the data carries at neither side: of a property the `$ref` target declares, its removal;
 * otherwise nothing the render bundle publishes changes.
 */
function exclusionOnly(at: KeywordSite, entry: PropertyEntry): Verdict {
  const removal = entry.before === undefined && declares(at.parents.before, entry.name);
  return { class: removal ? excludedTarget(at, entry.name) : N, rule: 'property-exclusion' };
}

/**
 * Whether the target of an unmerged `$ref` declares a property: a resolved target by its `properties`, an unresolved
 * one (a raw view of a model file) may.
 */
function declares(schema: ModelNode, name: string): boolean {
  const target = childOf(schema, '$ref');
  if (target === undefined) return false;
  if (!isMap(target)) return true;
  const own = propertyOf(target, name);
  return (own !== undefined && !isFalse(own)) || declares(target, name);
}

/** An exclusion of a property the `$ref` target declares: its removal (risky for writers, breaking for readers when required). */
function excludedTarget(at: KeywordSite, name: string): ChangeClass {
  if (at.lens.side === 'out') return requiredNames(at.parents.before).has(name) ? B : N;
  return finish(RISKY, at.lens);
}

function visibleNames(node: ModelNode | undefined, side: Side): string[] {
  return entriesOf(node)
    .filter(([, item]) => !hidden(item, side))
    .map(([name]) => name);
}

function commonNames(list: readonly string[], other: readonly string[]): string[] {
  return list.filter((name) => other.includes(name));
}

function propertyOrder(at: KeywordSite): SchemaRel[] {
  const before = visibleNames(at.pair.before, at.lens.side);
  const after = visibleNames(at.pair.after, at.lens.side);
  if (commonNames(before, after).join('\0') === commonNames(after, before).join('\0')) return [];
  return [
    {
      path: at.path,
      action: 'reorder',
      keyword: at.keyword,
      class: A,
      rule: 'properties-order',
      before,
      after,
    },
  ];
}

/** `properties`: names added or removed, common ones compared, and the order of the common names. */
export function properties(at: KeywordSite): SchemaItem[] {
  const before = new Map(entriesOf(at.pair.before));
  const after = new Map(entriesOf(at.pair.after));
  const changes = unionKeys(before, after).flatMap((name) =>
    propertyChanges(at, { name, before: before.get(name), after: after.get(name) }),
  );
  return [...changes, ...propertyOrder(at)];
}

// ---- named schema maps ----------------------------------------------------------------------------------------------

/** `patternProperties`, `dependentSchemas`: entries added tighten, removed loosen, common ones recurse. */
export function schemaMap(at: KeywordSite): SchemaItem[] {
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [rel(at.path, at.keyword, at.pair, presence(at, 'dependent'))];
  const before = new Map(entriesOf(at.pair.before));
  const after = new Map(entriesOf(at.pair.after));
  return unionKeys(before, after).flatMap((name) => {
    const pair = pairAt(before, after, name);
    const path = childPointer(at.path, name);
    if (pair.before !== undefined && pair.after !== undefined) return prefixed(at.recurse(pair, nested(at.lens)), path);
    return [rel(path, at.keyword, pair, presence({ ...at, pair }, 'dependent'))];
  });
}

/** `dependentRequired`: entries like a constraint, names inside an entry like `required`. */
export function dependentRequired(at: KeywordSite): SchemaRel[] {
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [rel(at.path, at.keyword, at.pair, presence(at, 'dependent'))];
  const before = new Map(entriesOf(at.pair.before));
  const after = new Map(entriesOf(at.pair.after));
  return unionKeys(before, after).flatMap((name) => {
    const pair = pairAt(before, after, name);
    const site = { ...at, pair, path: childPointer(at.path, name) };
    if (pair.before?.hash === pair.after?.hash) return [];
    if (pair.before === undefined || pair.after === undefined)
      return [rel(site.path, at.keyword, pair, presence(site, 'dependent'))];
    return requiredNamesChange(site, 'dependent');
  });
}

// ---- compositions -------------------------------------------------------------------------------------------------

/** asd `isSubschema`, as far as cheaply provable: equal, the outer accepts everything, the inner nothing, type sets. */
function isSubschema(inner: ModelNode, outer: ModelNode): boolean {
  if (inner.hash === outer.hash || acceptsEverything(outer) || isFalse(inner)) return true;
  const relation = typeRelation(inner, outer);
  return relation === 'equivalent' || relation === 'narrower';
}

/** A branch that another branch of the list already covers. */
function contained(branch: ModelNode, list: readonly ModelNode[]): boolean {
  return list.some((other) => other !== branch && isSubschema(branch, other));
}

/** Every branch admits a single type and no two branches share one (asd `disjointByType`). */
export function disjointByType(branches: readonly ModelNode[]): boolean {
  if (branches.length < 2) return false;
  const seen: string[] = [];
  for (const branch of branches) {
    const types = typeList(branch);
    if (types === undefined || types.length === 0) return false;
    if (types.some((type) => seen.some((other) => covers([other], type) || covers([type], other)))) return false;
    seen.push(...types);
  }
  return true;
}

/** A `oneOf`/`anyOf` branch added: wider for writers, new for readers unless another branch covers it. */
function branchAdded(at: KeywordSite, item: ModelNode, list: readonly ModelNode[]): ChangeClass {
  if (contained(item, list)) return covered(at);
  return at.lens.side === 'in' ? N : B;
}

/** A branch another branch covers: the union of an `anyOf` stays the same (asd's equivalence check: annotation). */
function covered(at: KeywordSite): ChangeClass {
  return at.keyword === 'anyOf' ? A : N;
}

/** A `oneOf`/`anyOf` branch removed: rejects writers unless a remaining branch covers it. */
function branchRemoved(at: KeywordSite, item: ModelNode, list: readonly ModelNode[]): ChangeClass {
  if (contained(item, list)) return covered(at);
  return at.lens.side === 'out' ? N : B;
}

function compositionMembers(
  at: KeywordSite,
  sides: { before: readonly ModelNode[]; after: readonly ModelNode[] },
): SchemaItem[] {
  const afterHashes = new Set(sides.after.map((item) => item.hash));
  const beforeHashes = new Set(sides.before.map((item) => item.hash));
  const onlyBefore = sides.before.filter((item) => !afterHashes.has(item.hash));
  const onlyAfter = sides.after.filter((item) => !beforeHashes.has(item.hash));
  const paired = Math.min(onlyBefore.length, onlyAfter.length);
  const member = (item: ModelNode, list: readonly ModelNode[]) => childPointer(at.path, list.indexOf(item));
  const allOf = at.keyword === 'allOf';
  const rule = allOf ? 'all-of-member' : 'composition-member';
  const added = (item: ModelNode): ChangeClass => (allOf ? tighten(at.lens.side) : branchAdded(at, item, sides.after));
  const removed = (item: ModelNode): ChangeClass =>
    allOf ? loosen(at.lens.side) : branchRemoved(at, item, sides.after);
  return [
    ...onlyBefore.slice(0, paired).flatMap((item, index) => {
      const pair = { before: item, ...optionalNode('after', onlyAfter[index]) };
      return prefixed(at.recurse(pair, nested(at.lens)), member(item, sides.before));
    }),
    ...onlyAfter
      .slice(paired)
      .map((item) => rel(member(item, sides.after), at.keyword, { after: item }, { class: added(item), rule })),
    ...onlyBefore
      .slice(paired)
      .map((item) => rel(member(item, sides.before), at.keyword, { before: item }, { class: removed(item), rule })),
  ];
}

/** `oneOf`, `anyOf`, `allOf`: identical members match; the others pair in order and recurse; the rest are added or removed. */
export function composition(at: KeywordSite): SchemaItem[] {
  const rule = at.keyword === 'allOf' ? 'all-of-member' : 'composition-member';
  if (at.pair.before === undefined || at.pair.after === undefined)
    return [rel(at.path, at.keyword, at.pair, presence(at, rule))];
  const before = itemsOf(at.pair.before);
  const after = itemsOf(at.pair.after);
  const changes = compositionMembers(at, { before, after });
  return changes.length > 0 ? changes : [rel(at.path, at.keyword, at.pair, { class: A, rule })];
}

/**
 * `oneOf` ↔ `anyOf` with the same branches (asd `combinerKeyClassifyRule`): an annotation when the branches are
 * disjoint by type; `anyOf` accepts the overlaps `oneOf` rejects.
 */
export function combinerSwap(lens: Lens, sides: { from: string; branches: readonly ModelNode[] }): Verdict {
  if (disjointByType(sides.branches)) return { class: A, rule: 'composition-keyword' };
  const widens = sides.from === 'oneOf';
  return { class: widens ? loosen(lens.side) : tighten(lens.side), rule: 'composition-keyword' };
}

// ---- tuples, items and permissiveness -----------------------------------------------------------------------------

/** `items` governs the positions after a tuple: `false` or a schema with keywords. */
function itemsGovern(schema: ModelNode | undefined): boolean {
  const value = childOf(schema, 'items');
  return isFalse(value) || (isMap(value) && entriesOf(value).length > 0);
}

/**
 * `prefixItems`: the tuple added narrows a request; a position added or removed changes what is valid there unless
 * `items` was unconstrained (asd `prefixItemsKeywordRule`, `tupleEntryClassifyRule`).
 */
export function prefixItems(at: KeywordSite): SchemaItem[] {
  const govern = (which: 'before' | 'after'): ChangeClass => (itemsGovern(at.parents[which]) ? B : N);
  if (at.pair.before === undefined || at.pair.after === undefined) {
    const added = at.pair.before === undefined;
    const cls = at.lens.side === 'in' ? (added ? B : govern('after')) : added ? govern('after') : B;
    return [rel(at.path, at.keyword, at.pair, { class: cls, rule: 'prefix-items' })];
  }
  const before = itemsOf(at.pair.before);
  const after = itemsOf(at.pair.after);
  const length = Math.max(before.length, after.length);
  return Array.from({ length }, (_, index) => index).flatMap((index) => {
    const pair = { ...optionalNode('before', before[index]), ...optionalNode('after', after[index]) };
    const path = childPointer(at.path, index);
    if (pair.before !== undefined && pair.after !== undefined) return prefixed(at.recurse(pair, nested(at.lens)), path);
    const added = pair.before === undefined;
    const cls = at.lens.side === 'in' ? (added ? B : govern('after')) : added ? govern('before') : B;
    return [rel(path, at.keyword, pair, { class: cls, rule: 'prefix-items' })];
  });
}

function validatesArrays(schema: ModelNode): boolean {
  const types = typeList(schema);
  return types === undefined || types.includes('array');
}

/** `items` (asd `itemsSchemaClassifyRule`): added to an array that was unconstrained narrows a request. */
export function items(at: KeywordSite): SchemaItem[] {
  const { before, after } = at.pair;
  if (before === undefined || after === undefined) {
    const validates = validatesArrays(at.parents.before);
    const cls =
      before === undefined ? (at.lens.side === 'in' ? (validates ? B : N) : validates ? N : B) : loosen(at.lens.side);
    return [rel(at.path, at.keyword, at.pair, { class: cls, rule: 'schema-keyword' })];
  }
  return prefixed(at.recurse({ before, after }, nested(at.lens)), at.path);
}

/** asd `permissiveness`: `false` 0, a schema 1, `true` or `{}` 2. */
function permissiveness(node: ModelNode | undefined): number {
  if (node === undefined || isTrue(node)) return 2;
  return isFalse(node) ? 0 : 1;
}

/** Added: `false` or a schema (an added `true` or `{}` carries the default and is no change); removed: more permissive. */
const PERMISSIVE: RuleSpec = directional('permissiveness', [B, N, N]);

/**
 * `additionalProperties`, `additionalItems`, `unevaluatedProperties`, `unevaluatedItems`: becoming less permissive
 * breaks writers; two schemas with keywords are compared keyword by keyword.
 */
export function permissive(at: KeywordSite): SchemaItem[] {
  const { before, after } = at.pair;
  if (before === undefined || after === undefined) return [ruleRel(at, PERMISSIVE)];
  if (bothSchemas(before, after)) return prefixed(at.recurse({ before, after }, nested(at.lens)), at.path);
  const less: ChangeClass = permissiveness(after) < permissiveness(before) ? B : N;
  const cls = at.lens.side === 'in' ? less : swap(less);
  return [rel(at.path, at.keyword, at.pair, { class: cls, rule: 'permissiveness' })];
}

/** Two schemas with keywords (neither `true`, `{}` nor `false`). */
function bothSchemas(before: ModelNode, after: ModelNode): boolean {
  return permissiveness(before) === 1 && permissiveness(after) === 1 && isMap(before) && isMap(after);
}

/** Schema-valued keywords (`contains`, `propertyNames`, `then`, `else`, `contentSchema`, `$ref`): asd `onlyAddBreaking`. */
export function schemaValued(at: KeywordSite): SchemaItem[] {
  const { before, after } = at.pair;
  if (before === undefined || after === undefined)
    return [rel(at.path, at.keyword, at.pair, presence(at, 'schema-keyword'))];
  return prefixed(at.recurse({ before, after }, nested(at.lens)), at.path);
}

const NOT_KEYWORD: RuleSpec = sided('not', [B, N, B], [N, B, B]);

/** `not`: its inner changes have the opposite effect, and risky ones break (asd `invertScope`, `negated`). */
export function not(at: KeywordSite): SchemaItem[] {
  const { before, after } = at.pair;
  if (before === undefined || after === undefined) return [ruleRel(at, NOT_KEYWORD)];
  const lens = { ...nested(at.lens), side: invertSide(at.lens.side), negated: !at.lens.negated };
  return prefixed(at.recurse({ before, after }, lens), at.path);
}
