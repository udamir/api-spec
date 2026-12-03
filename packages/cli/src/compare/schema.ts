/**
 * Schemas of the effective model (AD §16.3): every reference dereferenced; a schema outside any reference cycle is built
 * once and shared by identity; a reference cycle (strongly connected component) is canonicalized once as a table whose
 * members reference each other as `{"$cycle": n}`, numbered from a name-independent root found by colour refinement, so
 * renamed copies of recursive schemas hash identically. `$ref` siblings are intersected with the target where the
 * intersection is one keyword (bounds, `required`, `enum`, equal values); an overlap without one is kept as written and
 * recorded as a `ref-sibling-conflict`.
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
const TREE_ONLY = (key: string): boolean => key.startsWith('x-aspec-');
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
/** Siblings whose meaning depends on adjacent keywords: a `$ref` with one of them is kept unmerged. */
const SIBLING_BLOCKERS: ReadonlySet<string> = new Set([
  'properties',
  'patternProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'items',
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

/** A discriminator's selection: wire value → selected schema hash. Name-independent (AD §8.6 independent checks). */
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
  #cycle: CycleMode | undefined;
  #pending: PendingFact[] | undefined;

  constructor(input: { readonly doc: Json; readonly graph: SchemaGraph; readonly nodes: NodeFactory }) {
    this.#doc = input.doc;
    this.#graph = input.graph;
    this.nodes = input.nodes;
  }

  /** The node a schema reference id stands for. */
  deref(id: string, src: string): ModelNode {
    this.usedIds.add(id);
    const target = getAtPointer(this.#doc, id);
    if (target === undefined) return this.nodes.leaf({ $unresolved: `#${id}` }, src);
    if (this.#graph.cycles.has(id)) return this.#cyclic(id, src);
    const hit = this.#memo.get(id);
    if (hit !== undefined) return hit;
    const saved = this.#cycle;
    this.#cycle = undefined;
    const node = this.schema(target, id);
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
    const merged = this.#mergeSiblings(entries, src);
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

  /** `$ref` with siblings: the intersection with the target when it is expressible keyword by keyword. */
  #mergeSiblings(entries: readonly ModelEntry[], src: string): ModelNode | undefined {
    const target = entries.find(([key]) => key === '$ref')?.[1];
    const siblings = entries.filter(([key]) => key !== '$ref');
    if (target?.t !== 'map' || siblings.some(([key]) => blocksMerge(key))) return undefined;
    return this.#intersectAll(new Map(target.entries), siblings, src);
  }

  #intersectAll(merged: Map<string, ModelNode>, siblings: readonly ModelEntry[], src: string): ModelNode | undefined {
    const conflicts: string[] = [];
    for (const [key, node] of siblings) {
      const folded = this.#intersect(key, merged.get(key), node, childPointer(src, key));
      if (folded === undefined) conflicts.push(key);
      else merged.set(key, folded);
    }
    for (const keyword of conflicts) this.conflicts.push({ pointer: src, keyword });
    return conflicts.length === 0 ? this.nodes.map([...merged], src) : undefined;
  }

  #intersect(key: string, own: ModelNode | undefined, sibling: ModelNode, src: string): ModelNode | undefined {
    if (own === undefined || own.hash === sibling.hash) return sibling;
    const a = numberOf(own);
    const b = numberOf(sibling);
    if (a !== undefined && b !== undefined && (FOLD_MIN.has(key) || FOLD_MAX.has(key)))
      return this.nodes.leaf(FOLD_MIN.has(key) ? Math.min(a, b) : Math.max(a, b), src);
    return this.#foldList(key, valuesOf(own), valuesOf(sibling), src);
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
    if (key !== 'enum') return undefined;
    const keep = new Set(y.map(canonicalJson));
    return this.nodes.seq(leaves(x.filter((item) => keep.has(canonicalJson(item)))), src);
  }
}

/** A sibling keyword whose meaning depends on adjacent keywords, or a `$` keyword other than `$comment`. */
function blocksMerge(key: string): boolean {
  return (key.startsWith('$') && key !== '$comment') || SIBLING_BLOCKERS.has(key);
}

function numberOf(node: ModelNode): number | undefined {
  return node.t === 'leaf' && typeof node.value === 'number' ? node.value : undefined;
}

function valuesOf(node: ModelNode): Json[] | undefined {
  return 'items' in node ? node.items.map((item) => (item.t === 'leaf' ? item.value : null)) : undefined;
}
