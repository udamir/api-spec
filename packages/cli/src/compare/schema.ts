/**
 * Schemas of the effective model: every reference dereferenced; a schema outside any reference cycle is built
 * once and shared by identity; a reference cycle (strongly connected component) is canonicalized once as a table whose
 * members reference each other as `{"$cycle": n}`, numbered from a name-independent root found by colour refinement, so
 * renamed copies of recursive schemas hash identically. `$ref` siblings are intersected with the target where the
 * intersection is one keyword, as the render bundle merges a projection: bounds, `required`, `enum`, `type`, `allOf`,
 * equal values, annotations (the projection's `description`, `title`, ... win; `examples` are joined; `deprecated`,
 * `readOnly`, `writeOnly` are true when either side is) and `properties` member by member (exclusions, tightened
 * properties, new properties of an open target). An overlap without one is kept as written and recorded as a
 * `ref-sibling-conflict`.
 */
import { childContext, object, type Context } from '../oas/index.ts';
import {
  canonicalJson,
  childPointer,
  codePointCompare,
  getAtPointer,
  getOr,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  sha256,
  type Json,
  type JsonObject,
  type Sha256,
} from '../util/index.ts';
import { NodeFactory, type ModelEntry, type ModelNode } from './node.ts';
import { NON_VALIDATING, mappingId, refId, type SchemaGraph } from './refs.ts';

const SCHEMA = object('Schema');
const TREE_ONLY = (key: string): boolean => key.startsWith('x-aspec-') || key === 'x-postgresql-table';
/** Keywords whose intersection is the smaller / the larger bound. */
const FOLD_MIN: ReadonlySet<string> = new Set([
  'maxLength',
  'maxItems',
  'maxProperties',
  'maximum',
  'exclusiveMaximum',
  'maxContains',
]);
const FOLD_MAX: ReadonlySet<string> = new Set([
  'minLength',
  'minItems',
  'minProperties',
  'minimum',
  'exclusiveMinimum',
  'minContains',
]);
/** Annotations a projection overrides: the use site's value wins, as in the render bundle's merge. */
const OVERRIDES: ReadonlySet<string> = new Set(['title', 'description', '$comment', 'example', 'externalDocs', 'xml']);
/** Flags whose intersection is `true` when either side says so. */
const FLAGS: ReadonlySet<string> = new Set(['deprecated', 'readOnly', 'writeOnly', 'uniqueItems']);
/** Target keywords that decide about property names `properties` does not list. */
const PROPERTY_CONTEXT: readonly string[] = ['additionalProperties', 'patternProperties', 'unevaluatedProperties'];
/** Siblings whose meaning depends on adjacent keywords: a `$ref` with one of them is kept unmerged. */
const SIBLING_BLOCKERS: ReadonlySet<string> = new Set([
  'patternProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'prefixItems',
  'unevaluatedItems',
  'contains',
  'minContains',
  'maxContains',
  'if',
  'then',
  'else',
  'discriminator',
]);

/** A discriminator's selection: wire value → selected schema hash. Name-independent. */
export interface DiscriminatorFact {
  readonly owner: Sha256;
  readonly propertyName: string;
  readonly values: Readonly<Record<string, Sha256>>;
}

export interface RefSiblingConflict {
  readonly pointer: string;
  readonly keyword: string;
}

/** A discriminator property name as text (`''` when it is not a string). */
function selectorless(value: Json | undefined): string {
  return isString(value) ? value : '';
}

/** `false`, `{not: {}}` or `{not: true}` (tree-only keywords ignored): the schema no instance satisfies. */
export function isFalseSchema(value: Json): boolean {
  if (value === false) return true;
  if (!isJsonObject(value)) return false;
  const keys = Object.keys(value).filter((key) => !TREE_ONLY(key));
  const not = getProp(value, 'not');
  const empty = not === true || (isJsonObject(not) && Object.keys(not).every(TREE_ONLY));
  return keys.length === 1 && keys[0] === 'not' && empty;
}

type CycleMode =
  | { readonly members: readonly string[]; readonly slots: string[] }
  | { readonly members: readonly string[]; readonly index: ReadonlyMap<string, number> };

/** One colour refinement step of a member: its shape and the colours of the members its slots reference. */
function refine(
  input: { shape: ReadonlyMap<string, Sha256>; slots: ReadonlyMap<string, readonly string[]> },
  colour: ReadonlyMap<string, Sha256>,
  member: string,
): Sha256 {
  const slots = getOr(input.slots, member, []).map((slot) => getOr(colour, slot, ''));
  return sha256(`W${getOr(input.shape, member, '')}|${slots.join(',')}`);
}

interface PendingFact {
  readonly owner: ModelNode;
  readonly propertyName: string;
  readonly values: Readonly<Record<string, Sha256 | { readonly cycle: number }>>;
}

/** Builds schema nodes for one document. */
export class SchemaBuilder {
  readonly nodes: NodeFactory;
  readonly usedIds = new Set<string>();
  readonly facts = new Map<string, DiscriminatorFact>();
  readonly conflicts: RefSiblingConflict[] = [];
  readonly #doc: Json;
  readonly #graph: SchemaGraph;
  readonly #memo = new Map<string, ModelNode>();
  readonly #members = new Map<string, ModelNode>();
  /** Ids whose schema is being built: a reference back into one is a cycle the graph did not list */
  readonly #building = new Set<string>();
  #cycle: CycleMode | undefined;
  #pending: PendingFact[] | undefined;

  constructor(input: { readonly doc: Json; readonly graph: SchemaGraph; readonly nodes: NodeFactory }) {
    this.#doc = input.doc;
    this.#graph = input.graph;
    this.nodes = input.nodes;
  }

  /**
   * The node a schema reference id stands for. A reference back into a schema still being built, on a cycle the graph
   * does not list (it was built from other roots), stays an unresolved leaf instead of recursing without end.
   */
  deref(id: string, src: string): ModelNode {
    this.usedIds.add(id);
    const target = getAtPointer(this.#doc, id);
    if (target === undefined || this.#building.has(id)) return this.nodes.leaf({ $unresolved: `#${id}` }, src);
    if (this.#graph.cycles.has(id)) return this.#cyclic(id, src);
    const hit = this.#memo.get(id);
    if (hit !== undefined) return hit;
    const saved = this.#cycle;
    this.#cycle = undefined;
    this.#building.add(id);
    const node = this.schema(target, id);
    this.#building.delete(id);
    this.#cycle = saved;
    this.#memo.set(id, node);
    return node;
  }

  #cyclic(id: string, src: string): ModelNode {
    const members = getOr(this.#graph.cycles, id, [id]);
    const mode = this.#cycle;
    if (mode?.members === members) return this.#slot(mode, id, src);
    if (!this.#members.has(id)) this.#buildCycle(members);
    const built = this.#members.get(id);
    /* v8 ignore next -- building a cycle stores a node for every member */
    return built ?? this.nodes.leaf({ $unresolved: `#${id}` }, src);
  }

  /** A reference to a member of the cycle being built: a placeholder while shaping, the member index when final. */
  #slot(mode: CycleMode, id: string, src: string): ModelNode {
    if ('slots' in mode) {
      mode.slots.push(id);
      return this.nodes.cycle(-1, src);
    }
    return this.nodes.cycle(getOr(mode.index, id, -1), src);
  }

  #content(member: string): ModelNode {
    return this.schema(getOr(this.#graph.targets, member, null), member);
  }

  /** Shapes (content with placeholder slots) and the slots of every member of a cycle. */
  #shapes(members: readonly string[]): { shape: Map<string, Sha256>; slots: Map<string, readonly string[]> } {
    const shape = new Map<string, Sha256>();
    const slots = new Map<string, readonly string[]>();
    this.#pending = [];
    for (const member of members) {
      const mode = { members, slots: [] as string[] };
      this.#cycle = mode;
      shape.set(member, this.#content(member).hash);
      slots.set(member, mode.slots);
    }
    return { shape, slots };
  }

  /** Canonical numbering: refine colours until stable, root at the smallest colour, number by depth-first slot order. */
  static numbering(
    members: readonly string[],
    input: { shape: ReadonlyMap<string, Sha256>; slots: ReadonlyMap<string, readonly string[]> },
  ): string[] {
    let colour = new Map(input.shape);
    for (let round = 0; round < members.length; round++) {
      const next = new Map(members.map((member) => [member, refine(input, colour, member)]));
      const stable = new Set(next.values()).size === new Set(colour.values()).size;
      colour = next;
      if (stable && round > 0) break;
    }
    const root = members.reduce((best, member) =>
      codePointCompare(getOr(colour, member, ''), getOr(colour, best, '')) < 0 ? member : best,
    );
    const order: string[] = [];
    const stack = [root];
    for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
      if (order.includes(member)) continue;
      order.push(member);
      stack.push(
        ...getOr(input.slots, member, [])
          .toReversed()
          .filter((slot) => !order.includes(slot)),
      );
    }
    return order;
  }

  #buildCycle(members: readonly string[]): void {
    const savedCycle = this.#cycle;
    const savedPending = this.#pending;
    const order = SchemaBuilder.numbering(members, this.#shapes(members));
    const index = new Map(order.map((member, at) => [member, at]));
    this.#pending = [];
    this.#cycle = { members, index };
    const content = order.map((member): [string, ModelNode] => [member, this.#content(member)]);
    this.#cycle = savedCycle;
    const nodes = content.map(([, node]) => node);
    const table = {
      members: nodes,
      hash: NodeFactory.digest(
        'T',
        nodes.map((node) => node.hash),
      ),
    };
    const built = content.map(([member, node], at) => [member, this.nodes.member(node, table, at)] as const);
    for (const [member, node] of built) this.#members.set(member, node);
    const hashes = new Map(built.map(([, node], at) => [at, node.hash]));
    for (const fact of this.#pending) this.#record(fact, hashes, table.hash);
    this.#pending = savedPending;
  }

  #record(fact: PendingFact, hashes: ReadonlyMap<number, Sha256>, table?: Sha256): void {
    const values = objectFromEntries(
      Object.entries(fact.values).map(([key, value]) => [
        key,
        isString(value) ? value : getOr(hashes, value.cycle, ''),
      ]),
    );
    const owner = table === undefined ? fact.owner.hash : sha256(`Y${fact.owner.hash}|${table}`);
    this.facts.set(canonicalJson({ owner, propertyName: fact.propertyName, values }), {
      owner,
      propertyName: fact.propertyName,
      values: Object.fromEntries(
        Object.entries(values).filter((entry): entry is [string, string] => isString(entry[1])),
      ),
    });
  }

  /** The node of a schema value at `src`. */
  schema(value: Json, src: string): ModelNode {
    if (value === true) return this.nodes.map([], src);
    if (isFalseSchema(value)) return this.nodes.leaf(false, src);
    if (!isJsonObject(value)) return this.nodes.leaf(value, src);
    const members = Object.entries(value)
      .filter(([key]) => !TREE_ONLY(key) && !NON_VALIDATING.has(key))
      .sort(([a], [b]) => codePointCompare(a, b));
    const [only, second] = members;
    if (only !== undefined && second === undefined && only[0] === '$ref' && isString(only[1]))
      return this.#reference(only[1], src);
    return this.#object(value, members, src);
  }

  #reference(ref: string, src: string): ModelNode {
    const id = refId(ref);
    return id === undefined ? this.nodes.leaf({ $unresolved: ref }, src) : this.deref(id, src);
  }

  #object(value: JsonObject, members: readonly (readonly [string, Json])[], src: string): ModelNode {
    const entries: ModelEntry[] = [];
    let fact: Omit<PendingFact, 'owner'> | undefined;
    for (const [key, member] of members) {
      const at = childPointer(src, key);
      if (key === 'discriminator' && isJsonObject(member)) {
        const built = this.#discriminator(member, value, at);
        entries.push([key, built.node]);
        fact = { propertyName: selectorless(getProp(member, 'propertyName')), values: built.values };
      } else entries.push([key, this.#member(value, [key, member], at)]);
    }
    const merged = this.#mergeSiblings(entries, src) ?? this.#mergeBase(value, entries, src);
    const node = merged ?? this.nodes.map(entries, src);
    if (fact !== undefined) this.#fact({ owner: node, ...fact });
    return node;
  }

  #fact(fact: PendingFact): void {
    if (this.#cycle === undefined) this.#record(fact, new Map());
    else if (!('slots' in this.#cycle)) this.#pending?.push(fact);
  }

  #member(parent: JsonObject, [key, value]: readonly [string, Json], src: string): ModelNode {
    if (key === '$ref') return isString(value) ? this.#reference(value, src) : this.nodes.leaf(value, src);
    if (key === 'properties' && isJsonObject(value)) return this.#properties(parent, value, src);
    return this.#keyword(childContext(SCHEMA, key, value), value, src);
  }

  #keyword(context: Context, value: Json, src: string): ModelNode {
    if (context.kind === 'object' && context.type === 'Schema') return this.schema(value, src);
    if (context.kind === 'map' && isJsonObject(value))
      return this.nodes.map(
        Object.entries(value).map(([name, item]) => [name, this.schema(item, childPointer(src, name))]),
        src,
      );
    return isJsonArray(value) ? this.#array(context.kind, value, src) : this.nodes.leaf(value, src);
  }

  #array(kind: string, value: readonly Json[], src: string): ModelNode {
    if (kind === 'list')
      return this.nodes.seq(
        value.map((item, index) => this.schema(item, childPointer(src, index))),
        src,
      );
    const leaves = value.map((item, index) => this.nodes.leaf(item, childPointer(src, index)));
    if (kind === 'set') return this.nodes.set(leaves, src);
    return kind === 'sequence' ? this.nodes.seq(leaves, src) : this.nodes.leaf(value, src);
  }

  /** `properties` in authored order; in a closed object a `false` property that is not required is no property at all. */
  #properties(parent: JsonObject, properties: JsonObject, src: string): ModelNode {
    const closed =
      getProp(parent, 'additionalProperties') === false && getProp(parent, 'patternProperties') === undefined;
    const list = getProp(parent, 'required');
    const required = new Set(isJsonArray(list) ? list.map(String) : []);
    const entries = Object.entries(properties).filter(
      ([name, item]) => !TREE_ONLY(name) && !(closed && isFalseSchema(item) && !required.has(name)),
    );
    return this.nodes.map(
      entries.map(([name, item]) => [name, this.schema(item, childPointer(src, name))]),
      src,
      true,
    );
  }

  #discriminator(
    discriminator: JsonObject,
    owner: JsonObject,
    src: string,
  ): { node: ModelNode; values: Record<string, Sha256 | { cycle: number }> } {
    const effective = new Map<string, { id: string; src: string }>();
    const mapping = getProp(discriminator, 'mapping');
    for (const [name, value] of isJsonObject(mapping) ? Object.entries(mapping) : []) {
      const id = isString(value) ? mappingId(value) : undefined;
      if (id !== undefined) effective.set(name, { id, src: childPointer(childPointer(src, 'mapping'), name) });
    }
    this.#implicitMapping(owner, effective, src);
    const entries: ModelEntry[] = Object.entries(discriminator)
      .filter(([key]) => key !== 'mapping' && !TREE_ONLY(key))
      .map(([key, value]) => [key, this.nodes.leaf(value, childPointer(src, key))]);
    const values: Record<string, Sha256 | { cycle: number }> = {};
    const mapped: ModelEntry[] = [...effective]
      .sort(([a], [b]) => codePointCompare(a, b))
      .map(([name, target]) => {
        const node = this.deref(target.id, target.src);
        values[name] = node.t === 'cycle' ? { cycle: node.n } : node.hash;
        return [name, node];
      });
    if (mapped.length > 0) entries.push(['mapping', this.nodes.map(mapped, childPointer(src, 'mapping'))]);
    return { node: this.nodes.map(entries, src), values };
  }

  /** Implicit mapping values: component names of `oneOf`/`anyOf` members not mapped explicitly. */
  #implicitMapping(owner: JsonObject, effective: Map<string, { id: string; src: string }>, src: string): void {
    const explicit = new Set([...effective.values()].map((target) => target.id));
    const parent = src.slice(0, src.lastIndexOf('/'));
    for (const combinator of ['oneOf', 'anyOf']) {
      const members = getProp(owner, combinator);
      (isJsonArray(members) ? members : []).forEach((member, index) => {
        const ref = getAtPointer(member, '/$ref');
        const id = isString(ref) ? refId(ref) : undefined;
        const name = id === undefined ? undefined : /^\/components\/schemas\/([^/]+)$/.exec(id)?.[1];
        if (id === undefined || name === undefined || explicit.has(id) || effective.has(name)) return;
        effective.set(name.replaceAll('~1', '/').replaceAll('~0', '~'), {
          id,
          src: childPointer(childPointer(parent, combinator), index),
        });
      });
    }
  }

  /**
   * `$ref` with siblings: the intersection with the target when it is expressible keyword by keyword. A target that is a
   * member of a reference cycle stays unmerged (cycles-01; its conflicts are still recorded): the merged root would leave
   * the cycle, and the nested occurrences of the member (`children[]` of a recursive `Node`) would never be compared.
   */
  #mergeSiblings(entries: readonly ModelEntry[], src: string): ModelNode | undefined {
    const target = entries.find(([key]) => key === '$ref')?.[1];
    const siblings = entries.filter(([key]) => key !== '$ref');
    if (target?.t !== 'map' || siblings.some(([key]) => blocksMerge(key))) return undefined;
    const merged = this.#intersectMap(target.entries, siblings, src);
    for (const keyword of merged.conflicts) this.conflicts.push({ pointer: src, keyword });
    return target.scc === undefined ? merged.node : undefined;
  }

  /**
   * A schema that inherits one base, `{ …own, allOf: [{ $ref }] }`: its own keywords folded into the base the way `$ref`
   * siblings are, its own properties first (as the render bundle merges a tree file, where `properties` precede `allOf`).
   * An own property that only holds its place (`{}`) leaves the base's property as it is. A base on a reference cycle,
   * or a fold without a single-keyword intersection, stays unmerged.
   */
  #mergeBase(value: JsonObject, entries: readonly ModelEntry[], src: string): ModelNode | undefined {
    const target = inheritedBase(value, entries);
    const siblings = entries.filter(([key]) => key !== 'allOf');
    if (target?.t !== 'map' || target.scc !== undefined || siblings.some(([key]) => blocksMerge(key))) return undefined;
    return this.#intersectMap(target.entries, siblings, src, true).node;
  }

  /** A schema map with sibling keywords folded in, or the keywords that have no single-keyword intersection. */
  #intersectMap(
    target: readonly ModelEntry[],
    siblings: readonly ModelEntry[],
    src: string,
    ownFirst = false,
  ): { readonly node?: ModelNode; readonly conflicts: readonly string[] } {
    const merged = new Map(target);
    const conflicts: string[] = [];
    for (const [key, sibling] of siblings) {
      const folded = this.#intersect({
        key,
        own: merged.get(key),
        sibling,
        src: childPointer(src, key),
        merged,
        ownFirst,
      });
      if (folded === undefined) conflicts.push(key);
      else merged.set(key, folded);
    }
    if (conflicts.length > 0) return { conflicts };
    return { node: this.nodes.map(this.#closed(merged, src), src), conflicts };
  }

  #intersect(at: Fold): ModelNode | undefined {
    if (at.key === 'properties') return this.#intersectProperties(at);
    if (at.key === 'items') return this.#intersectItems(at);
    return this.#intersectKeyword(at);
  }

  #intersectKeyword({ key, own, sibling, src }: Fold): ModelNode | undefined {
    if (own === undefined || own.hash === sibling.hash || OVERRIDES.has(key)) return sibling;
    if (FLAGS.has(key)) return flagOf(own) === true ? own : sibling;
    return this.#bound(key, own, sibling, src) ?? this.#fold(key, own, sibling, src);
  }

  #intersectItems({ merged, own, sibling, src, ownFirst }: Fold): ModelNode | undefined {
    // The unprefixed items of both schemas apply to the same positions.
    if (merged.has('prefixItems') || merged.has('unevaluatedItems') || merged.has('contains')) return undefined;
    if (own !== undefined) return this.#intersectSchemas(own, sibling, src, ownFirst);
    const type = merged.get('type');
    return type !== undefined && typesOf(type).includes('array') ? sibling : undefined;
  }

  /** Bounds: the smaller maximum, the larger minimum. */
  #bound(key: string, own: ModelNode, sibling: ModelNode, src: string): ModelNode | undefined {
    const a = numberOf(own);
    const b = numberOf(sibling);
    if (a === undefined || b === undefined) return undefined;
    if (FOLD_MIN.has(key)) return this.nodes.leaf(Math.min(a, b), src);
    return FOLD_MAX.has(key) ? this.nodes.leaf(Math.max(a, b), src) : undefined;
  }

  #fold(key: string, own: ModelNode, sibling: ModelNode, src: string): ModelNode | undefined {
    if (key === 'allOf') return this.#concat(own, sibling, src);
    if (key === 'type') return this.#types(own, sibling, src);
    return this.#foldList(key, valuesOf(own), valuesOf(sibling), src);
  }

  /** `allOf`: both lists of parts apply. */
  #concat(own: ModelNode, sibling: ModelNode, src: string): ModelNode | undefined {
    return own.t === 'seq' && sibling.t === 'seq' ? this.nodes.seq([...own.items, ...sibling.items], src) : undefined;
  }

  /** `type`: the types both allow (a one-member list is the single type); none in common is a conflict. */
  #types(own: ModelNode, sibling: ModelNode, src: string): ModelNode | undefined {
    const allowed = new Set(typesOf(sibling).map(canonicalJson));
    const both = typesOf(own).filter((item) => allowed.has(canonicalJson(item)));
    const [only] = both;
    if (only === undefined) return undefined;
    if (both.length === typesOf(own).length) return own;
    if (both.length === 1) return this.nodes.leaf(only, src);
    return this.nodes.set(
      both.map((item, index) => this.nodes.leaf(item, childPointer(src, index))),
      src,
    );
  }

  #foldList(
    key: string,
    x: readonly Json[] | undefined,
    y: readonly Json[] | undefined,
    src: string,
  ): ModelNode | undefined {
    if (x === undefined || y === undefined) return undefined;
    const leaves = (items: readonly Json[]): ModelNode[] =>
      items.map((item, index) => this.nodes.leaf(item, childPointer(src, index)));
    if (key === 'required') return this.nodes.set(leaves([...new Set([...x, ...y].map(String))]), src);
    const seen = new Set(x.map(canonicalJson));
    if (key === 'examples')
      return this.nodes.seq(leaves([...x, ...y.filter((item) => !seen.has(canonicalJson(item)))]), src);
    if (key !== 'enum') return undefined;
    const keep = new Set(y.map(canonicalJson));
    return this.nodes.seq(leaves(x.filter((item) => keep.has(canonicalJson(item)))), src);
  }

  /**
   * `properties`: each sibling property intersected with the target's; a property the target does not declare is added
   * only where nothing else in the target decides about undeclared names (`additionalProperties`, ...), unless it is an
   * exclusion. Target order first, new names after; for an inherited base, the schema's own names first.
   */
  #intersectProperties(at: Fold): ModelNode | undefined {
    const { own, sibling, src, merged, ownFirst } = at;
    const base = own === undefined ? [] : own.t === 'omap' ? own.entries : undefined;
    if (base === undefined || sibling.t !== 'omap') return undefined;
    const open = isOpen(merged);
    const inherited = new Map(base);
    const properties = new Map(ownFirst ? [] : base);
    for (const [name, node] of sibling.entries) {
      const next = this.#intersectProperty(inherited.get(name), node, { open, src: childPointer(src, name), ownFirst });
      if (next === undefined) return undefined;
      properties.set(name, next);
    }
    return this.nodes.map([...properties, ...base.filter(([name]) => !properties.has(name))], src, true);
  }

  /** A sibling property: intersected with the target's, or new (in an open target, or an exclusion). */
  #intersectProperty(
    current: ModelNode | undefined,
    node: ModelNode,
    at: { readonly open: boolean; readonly src: string; readonly ownFirst: boolean },
  ): ModelNode | undefined {
    if (current !== undefined) return this.#intersectSchemas(current, node, at.src, at.ownFirst);
    return at.open || isFalseNode(node) ? node : undefined;
  }

  /** Two schemas as one: `true` and `false` absorb, maps fold keyword by keyword. */
  #intersectSchemas(target: ModelNode, sibling: ModelNode, src: string, ownFirst: boolean): ModelNode | undefined {
    const absorbed = absorb(target, sibling);
    if (absorbed !== undefined) return absorbed;
    if (target.t !== 'map' || sibling.t !== 'map' || sibling.entries.some(([key]) => blocksMerge(key)))
      return undefined;
    return this.#intersectMap(target.entries, sibling.entries, src, ownFirst).node;
  }

  /** In a closed object a `false` property that is not required is no property at all (as `#properties` builds it). */
  #closed(merged: Map<string, ModelNode>, src: string): ModelEntry[] {
    const properties = merged.get('properties');
    const closed = flagOf(merged.get('additionalProperties')) === false && !merged.has('patternProperties');
    if (!closed || properties?.t !== 'omap') return [...merged];
    const required = new Set((valuesOf(merged.get('required')) ?? []).map(String));
    const kept = properties.entries.filter(([name, node]) => !isFalseNode(node) || required.has(name));
    if (kept.length === properties.entries.length) return [...merged];
    merged.set('properties', this.nodes.map(kept, childPointer(src, 'properties'), true));
    return [...merged];
  }
}

/** One sibling keyword folded into the merged keywords of its target. */
interface Fold {
  readonly key: string;
  readonly own: ModelNode | undefined;
  readonly sibling: ModelNode;
  readonly src: string;
  /** The target's keywords with the siblings folded so far */
  readonly merged: ReadonlyMap<string, ModelNode>;
  /** The sibling's property names come first (an inherited base), not the target's */
  readonly ownFirst: boolean;
}

/** `true` and `false` absorb: `x ∧ true = x`, `x ∧ false = false`, and equal schemas are one. */
function absorb(target: ModelNode, sibling: ModelNode): ModelNode | undefined {
  if (target.hash === sibling.hash || isTrueNode(sibling) || isFalseNode(target)) return target;
  return isFalseNode(sibling) || isTrueNode(target) ? sibling : undefined;
}

/** Whether no target keyword decides about property names `properties` does not list. */
function isOpen(merged: ReadonlyMap<string, ModelNode>): boolean {
  return !PROPERTY_CONTEXT.some((key) => {
    const node = merged.get(key);
    return node !== undefined && !isTrueNode(node);
  });
}

/** A sibling keyword whose meaning depends on adjacent keywords, or a `$` keyword other than `$comment`. */
function blocksMerge(key: string): boolean {
  return (key.startsWith('$') && key !== '$comment') || SIBLING_BLOCKERS.has(key);
}

function numberOf(node: ModelNode): number | undefined {
  return node.t === 'leaf' && typeof node.value === 'number' ? node.value : undefined;
}

function flagOf(node: ModelNode | undefined): Json | undefined {
  return node?.t === 'leaf' ? node.value : undefined;
}

function itemsOf(node: ModelNode | undefined): readonly ModelNode[] | undefined {
  return node !== undefined && 'items' in node ? node.items : undefined;
}

function valuesOf(node: ModelNode | undefined): Json[] | undefined {
  return itemsOf(node)?.map((item) => (item.t === 'leaf' ? item.value : null));
}

/** The node of the base a schema inherits: its only `allOf` part, when that part is only a reference. */
function inheritedBase(value: JsonObject, entries: readonly ModelEntry[]): ModelNode | undefined {
  const parts = getProp(value, 'allOf');
  const only = isJsonArray(parts) && parts.length === 1 ? parts[0] : undefined;
  if (!isJsonObject(only) || Object.keys(only).join() !== '$ref') return undefined;
  return itemsOf(entries.find(([key]) => key === 'allOf')?.[1])?.[0];
}

/** The members of a `type` keyword: a list, or one type. */
function typesOf(node: ModelNode): Json[] {
  return valuesOf(node) ?? [flagOf(node)].filter((item): item is Json => item !== undefined);
}

function isFalseNode(node: ModelNode): boolean {
  return node.t === 'leaf' && node.value === false;
}

function isTrueNode(node: ModelNode): boolean {
  return node.t === 'map' && node.entries.length === 0;
}
