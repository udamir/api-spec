/**
 * The ordering planner (AD §5.7, §16.4): the one place that decides key and set order, used by every writer
 * (`init`, `apply`, `fix`, `bundle`, `merge`). `order` returns a new value; `orderPlan` gives the same decisions as a
 * key list per map pointer, for comment-preserving AST edits. Element order of lists is never changed, except sets.
 */
import {
  walkContexts,
  ROOT_CONTEXTS,
  childContext,
  nodeKind,
  type Context,
  type NodeKind,
  type RootKind,
} from '../oas/index.ts';
import type { KeyOrderPlan } from '../yaml/index.ts';
import {
  codePointCompare,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { compareObjectKeys, compareSetElements, compareVersionKeys } from './keys.ts';

type KeyComparator = (a: string, b: string) => number;

/** How the keys of an object in a context compare, or `undefined` when they keep their order. */
function keyComparator(context: Context, kind: NodeKind): KeyComparator | undefined {
  if (kind === 'object' && context.kind === 'object') {
    const type = context.type;
    return (a, b) => compareObjectKeys(type, a, b);
  }
  if (kind === 'named-map') return codePointCompare;
  return kind === 'version-map' ? compareVersionKeys : undefined;
}

/** The ordered keys of an object in a context. */
export function orderedKeys(object: JsonObject, context: Context): readonly string[] {
  const compare = keyComparator(context, nodeKind(context, object));
  const keys = Object.keys(object);
  return compare === undefined ? keys : keys.sort(compare);
}

function orderObject(value: JsonObject, context: Context): Json {
  const compare = keyComparator(context, nodeKind(context, value));
  const entries = Object.entries(value);
  if (compare !== undefined) entries.sort(([a], [b]) => compare(a, b));
  return objectFromEntries(entries.map(([key, item]) => [key, orderIn(item, childContext(context, key, item))]));
}

function orderIn(value: Json, context: Context): Json {
  const kind = nodeKind(context, value);
  if (kind === 'opaque') return value;
  if (isJsonArray(value)) {
    const items = value.map((item, index) => orderIn(item, childContext(context, index, item)));
    return kind === 'set' ? items.sort(compareSetElements) : items;
  }
  return isJsonObject(value) ? orderObject(value, context) : value;
}

/** The value of a file of `root` kind in canonical order (a new value; the input is not changed). */
export function order(value: Json, root: RootKind): Json {
  return orderIn(value, ROOT_CONTEXTS[root]);
}

/** The canonical key order of every map of a value, by pointer (for `editYaml`). */
export function orderPlan(value: Json, root: RootKind): KeyOrderPlan {
  const plan = new Map<string, readonly string[]>();
  for (const node of walkContexts(value, ROOT_CONTEXTS[root])) {
    if (isJsonObject(node.value) && node.kind !== 'opaque')
      plan.set(node.pointer, orderedKeys(node.value, node.context));
  }
  return plan;
}
