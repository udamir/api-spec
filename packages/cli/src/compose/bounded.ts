/**
 * The bounded merge (performance-001..003): what `mergeDocument` falls back to when allof-merge's whole-document merge
 * reaches a limit. That merge inlines a component wherever a conjunction needs it, so a reference graph whose
 * conjunctions meet the same components along many paths (a DAG of `allOf`s, a reference cycle through an `allOf`) is
 * expanded once per path: exponential time and memory. Here every component reference is opaque (`opaque.ts`):
 *
 * 1. allof-merge merges the document once without following references; a conjunction with a component stays a
 *    conjunction node (`allOf` with an opaque member, or an opaque `$ref` with siblings).
 * 2. Each distinct conjunction (keyed by its canonical form) is merged once: its components inlined at the top level
 *    only (a component's own top-level conjunction resolved first), merged by the library, and the conjunctions left
 *    in the result queued in breadth-first order. A conjunction met again on its own resolution path (a reference
 *    cycle) stays a conjunction of named components.
 * 3. The output inlines a conjunction's merged form where it is not on the inlining path and its expanded size is at
 *    most `INLINE_LIMIT` nodes; otherwise it keeps the conjunction (`allOf` of `$ref`s to named components), which is
 *    equivalent. A conjunction written in the document is always replaced by its merged form.
 *
 * Every conjunction is analyzed once, so issues are reported once per conjunction, at the first place (breadth-first)
 * that reaches it. The number of conjunctions is capped (`MAX_CONJUNCTIONS`); past it the rest stay unmerged and one
 * BD-003 `limit` is reported. Iterative where depth follows the graph: no recursion grows with the number of schemas.
 */
import { mergeWithIssues, type MergeIssue } from 'allof-merge';
import {
  canonicalJson,
  formatPointer,
  getAtPointer,
  getProp,
  isJson,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { fromOpaque, isOpaqueRef, opaqueName, toOpaque } from './opaque.ts';

/** The merge options of every library call (AD §14.2 step 7). */
export const MERGE_OPTIONS = { mergeRefSibling: true, mergeCombinarySibling: true, keepSourceOrder: true } as const;

/** Largest expanded size (JSON nodes) of a nested conjunction written out in merged form. */
export const INLINE_LIMIT = 1_000;

/** Most distinct conjunctions one document is analyzed for. */
export const MAX_CONJUNCTIONS = 10_000;

/** A library issue with the pointer of the place it concerns in the merged document. */
export interface PlacedIssue {
  readonly issue: MergeIssue;
  /** Absent for an issue of the document's own merge: its source pointer or output path places it */
  readonly pointer?: string;
}

export interface BoundedResult {
  readonly document: JsonObject;
  readonly issues: readonly PlacedIssue[];
}

/** A conjunction node: an `allOf` with an opaque reference member, or an opaque `$ref` with siblings. */
export function isConjunction(value: Json | undefined): value is JsonObject {
  if (!isJsonObject(value)) return false;
  const allOf = getProp(value, 'allOf');
  if (isJsonArray(allOf) && allOf.some(isOpaqueRef)) return true;
  return isOpaqueRef(value) && Object.keys(value).length > 1;
}

interface Found {
  readonly path: readonly string[];
  readonly node: JsonObject;
}

/** The conjunction nodes of a value in document order, not entering them (the value itself excluded). */
function conjunctionsIn(value: Json): Found[] {
  const found: Found[] = [];
  const stack: { readonly path: readonly string[]; readonly value: Json }[] = [{ path: [], value }];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const { path, value: node } = next;
    if (path.length > 0 && isConjunction(node)) {
      found.push({ path, node });
      continue;
    }
    const entries = isJsonArray(node) ? node.map((item, i) => [String(i), item] as const) : childEntries(node);
    for (const [key, item] of entries.toReversed()) stack.push({ path: [...path, key], value: item });
  }
  return found;
}

function childEntries(value: Json): (readonly [string, Json])[] {
  return isJsonObject(value) ? Object.entries(value) : [];
}

function nodeCount(value: Json): number {
  let count = 0;
  const stack: Json[] = [value];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    count++;
    if (isJsonArray(next)) stack.push(...next);
    else if (isJsonObject(next)) stack.push(...Object.values(next));
  }
  return count;
}

/** A conjunction as one `allOf`: a `$ref` with siblings becomes an `allOf` member where the `$ref` is written. */
function asAllOf(node: JsonObject): JsonObject {
  const ref = getProp(node, '$ref');
  if (ref === undefined) return node;
  const allOf = getProp(node, 'allOf');
  const members: Json[] = [{ $ref: ref }, ...(isJsonArray(allOf) ? allOf : [])];
  return objectFromEntries(
    Object.entries(node).flatMap(([key, value]): [string, Json][] => {
      if (key === '$ref') return [['allOf', members]];
      return key === 'allOf' ? [] : [[key, value]];
    }),
  );
}

/** The conjunction with its component members inlined where `target` knows them. */
function inlined(node: JsonObject, target: (name: string) => Json | undefined): JsonObject {
  const whole = asAllOf(node);
  const allOf = getProp(whole, 'allOf');
  /* v8 ignore next -- a conjunction is an allOf once its $ref is a member */
  if (!isJsonArray(allOf)) return whole;
  const members = allOf.map((member) => {
    if (isConjunction(member)) return inlined(member, target);
    const name = isOpaqueRef(member) ? opaqueName(getProp(member, '$ref')) : undefined;
    return name === undefined ? member : (target(name) ?? member);
  });
  return objectFromEntries(Object.entries(whole).map(([key, value]) => [key, key === 'allOf' ? members : value]));
}

interface Entry {
  readonly key: string;
  /** Where the conjunction is first met (breadth-first): its place in the merged document */
  readonly pointer: string;
  /** The conjunction (opaque references) */
  readonly node: JsonObject;
  state: 'queued' | 'merging' | 'merged' | 'skipped';
  result?: Merged;
}

interface Merged {
  /** The merged form (opaque references), nested conjunctions kept */
  readonly value: Json;
  /** The nested conjunctions of `value`: their paths and entries */
  readonly children: readonly { readonly path: readonly string[]; readonly entry: Entry }[];
}

interface State {
  /** The document merged without following references (opaque references) */
  readonly doc: JsonObject;
  readonly entries: Map<string, Entry>;
  readonly queue: Entry[];
  readonly issues: PlacedIssue[];
  merged: number;
  depth: number;
  limited?: Entry;
}

/** The deepest chain of component conjunctions resolved inside one another (`allOf` over `allOf` over ...). */
const MAX_NESTING = 128;

function enter(state: State, node: JsonObject, pointer: string): Entry {
  const key = canonicalJson(node);
  const known = state.entries.get(key);
  if (known !== undefined) return known;
  const entry: Entry = { key, pointer, node, state: 'queued' };
  state.entries.set(key, entry);
  state.queue.push(entry);
  return entry;
}

/** A component's schema with its own top-level conjunction merged; `undefined` while it is being merged (a cycle). */
function componentValue(state: State, name: string): Json | undefined {
  const pointer = formatPointer(['components', 'schemas', name]);
  const node = getAtPointer(state.doc, pointer);
  if (!isConjunction(node)) return node;
  const entry = enter(state, node, pointer);
  mergeEntry(state, entry);
  return entry.result?.value;
}

function jsonOf(value: unknown): Json {
  const parsed: unknown = JSON.parse(JSON.stringify(value));
  /* v8 ignore next -- the merge of JSON is JSON */
  if (!isJson(parsed)) throw new Error('allof-merge returned a non-JSON value');
  return parsed;
}

/** One library merge of a schema in an OpenAPI 3.1 document of its own (no reference resolves); paths relative to it. */
function mergeSchema(schema: JsonObject, doc: JsonObject): { readonly value: Json; readonly issues: MergeIssue[] } {
  const dialect = getProp(doc, 'jsonSchemaDialect');
  const wrapper = {
    openapi: '3.1.0',
    ...(dialect === undefined ? {} : { jsonSchemaDialect: dialect }),
    info: { title: '', version: '' },
    paths: {},
    components: { schemas: { s: schema } },
  };
  const { result, issues } = mergeWithIssues(wrapper, MERGE_OPTIONS);
  const value = getAtPointer(jsonOf(result), '/components/schemas/s');
  /* v8 ignore next -- the library keeps the component it merged */
  if (value === undefined) throw new Error('allof-merge dropped the merged schema');
  return { value, issues: issues.map((issue) => ({ ...issue, path: issue.path.slice(3) })) };
}

/** A broken-reference issue about an opaque reference: a conjunction this merge resolves itself. */
function isOpaqueIssue(issue: MergeIssue): boolean {
  return issue.code === 'broken-ref' && opaqueName(issue.ref) !== undefined;
}

function placed(issue: MergeIssue, base: string): PlacedIssue {
  return { issue, pointer: `${base}${formatPointer(issue.path.map(String))}` };
}

function mergeEntry(state: State, entry: Entry): void {
  if (entry.state !== 'queued') return;
  if (state.merged >= MAX_CONJUNCTIONS || state.depth >= MAX_NESTING) {
    entry.state = 'skipped';
    state.limited ??= entry;
    return;
  }
  entry.state = 'merging';
  state.merged++;
  state.depth++;
  const merged = mergeSchema(
    inlined(entry.node, (name) => componentValue(state, name)),
    state.doc,
  );
  state.depth--;
  state.issues.push(
    ...merged.issues.filter((issue) => !isOpaqueIssue(issue)).map((issue) => placed(issue, entry.pointer)),
  );
  const nested = isConjunction(merged.value) ? [] : conjunctionsIn(merged.value);
  const children = nested.map((found) => ({
    path: found.path,
    entry: enter(state, found.node, `${entry.pointer}${formatPointer(found.path)}`),
  }));
  entry.result = { value: merged.value, children };
  entry.state = 'merged';
}

/** A value with `replacement` at `path` (copies along the path only). */
function withValueAt(value: Json, path: readonly string[], replacement: Json): Json {
  const [head, ...rest] = path;
  if (head === undefined) return replacement;
  if (isJsonArray(value))
    return value.map((item, i) => (String(i) === head ? withValueAt(item, rest, replacement) : item));
  /* v8 ignore next -- the path was found in this value, so every node on it is an array or an object */
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([key, item]) => [key, key === head ? withValueAt(item, rest, replacement) : item]),
  );
}

interface Written {
  readonly value: Json;
  readonly size: number;
}

/** An entry's output: its merged form with each nested conjunction written out when it is inlined. */
function written(result: Merged, done: ReadonlyMap<Entry, Written>): Written {
  let value = result.value;
  let size = nodeCount(value);
  for (const child of result.children) {
    const out = done.get(child.entry);
    if (out === undefined || out.size > INLINE_LIMIT) continue;
    value = withValueAt(value, child.path, out.value);
    size += out.size;
  }
  return { value, size };
}

interface Frame {
  readonly entry: Entry;
  readonly result: Merged;
  next: number;
}

/** Writes the entries reachable from `root` children first (iterative); an entry on the path stays a conjunction. */
function writeFrom(root: Entry, result: Merged, done: Map<Entry, Written>): void {
  const open = new Set<Entry>([root]);
  const stack: Frame[] = [{ entry: root, result, next: 0 }];
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const child = frame.result.children[frame.next]?.entry;
    if (child !== undefined) {
      frame.next++;
      if (child.result !== undefined && !done.has(child) && !open.has(child)) {
        open.add(child);
        stack.push({ entry: child, result: child.result, next: 0 });
      }
      continue;
    }
    stack.pop();
    open.delete(frame.entry);
    done.set(frame.entry, written(frame.result, done));
  }
}

/** The merged document: every conjunction written in it replaced by its merged form. */
function output(doc: JsonObject, sites: readonly { readonly found: Found; readonly entry: Entry }[]): Json {
  const done = new Map<Entry, Written>();
  let out: Json = doc;
  for (const { found, entry } of sites) {
    if (entry.result === undefined) continue;
    if (!done.has(entry)) writeFrom(entry, entry.result, done);
    const value = done.get(entry)?.value;
    /* v8 ignore next -- writing an entry records it */
    if (value !== undefined) out = withValueAt(out, found.path, value);
  }
  return out;
}

const LIMIT_ISSUE: MergeIssue = {
  code: 'expansion-budget',
  severity: 'warning',
  category: 'limit',
  message: 'Too many distinct compositions: the rest are kept unmerged.',
  path: [],
};

/** The bounded merge of a document (see the module comment). */
export function boundedMerge(doc: JsonObject): BoundedResult {
  const opaque = toOpaque(doc);
  const first = mergeWithIssues(opaque.doc, MERGE_OPTIONS);
  const merged = jsonOf(first.result);
  /* v8 ignore next -- the merge of a JSON document is a JSON document */
  if (!isJsonObject(merged)) throw new Error('allof-merge returned a non-object document');
  const state: State = { doc: merged, entries: new Map(), queue: [], issues: [], merged: 0, depth: 0 };
  const sites = conjunctionsIn(merged).map((found) => ({
    found,
    entry: enter(state, found.node, formatPointer(found.path)),
  }));
  // breadth-first: the queue grows while it is read
  for (const entry of state.queue) mergeEntry(state, entry);
  const document = fromOpaque(output(merged, sites), opaque.refs);
  /* v8 ignore next -- replacing schemas keeps the document an object */
  if (!isJsonObject(document)) throw new Error('the bounded merge lost the document');
  const own = first.issues.filter((issue) => !isOpaqueIssue(issue)).map((issue) => ({ issue }));
  const limit = state.limited === undefined ? [] : [{ issue: LIMIT_ISSUE, pointer: state.limited.pointer }];
  return { document, issues: [...own, ...state.issues, ...limit] };
}
