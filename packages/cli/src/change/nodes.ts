/**
 * Values on both sides of a replay: nodes read from a tree state, compared without the version fragments of their
 * references (the target's cascade moves them, a migration never writes them), and references inside a migration's
 * values re-pointed when the target moved their file or the file they name.
 */
import { contentContext, type StateFile } from '../migrate/index.ts';
import { getNode } from '../paths/index.ts';
import {
  HISTORY_KEY,
  VERSIONS_KEY,
  relativeReference,
  resolveReference,
  splitReference,
  stripVersionFragment,
} from '../revision/index.ts';
import { deepEqual, isJsonArray, isJsonObject, isString, objectFromEntries, type Json } from '../util/index.ts';

/** The value with every `$ref` string's version fragment removed (what a migration may write). */
export function withoutFragments(value: Json): Json {
  if (isJsonArray(value)) return value.map(withoutFragments);
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([key, member]): readonly [string, Json] => [
      key,
      key === '$ref' && isString(member) ? stripVersionFragment(member) : withoutFragments(member),
    ]),
  );
}

/** Whether two values are the same apart from member order and reference versions. */
export function same(a: Json | undefined, b: Json | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return deepEqual(withoutFragments(a), withoutFragments(b));
}

/** The root keys apply derives from the migrations (AD §12.2 step 5): a version map or a history, never authored. */
const DERIVED_ROOT_KEYS: ReadonlySet<string> = new Set([HISTORY_KEY, VERSIONS_KEY]);

/** A file's content without the root keys apply derives. */
function authored(content: Json): Json {
  if (!isJsonObject(content)) return content;
  return objectFromEntries(Object.entries(content).filter(([key]) => !DERIVED_ROOT_KEYS.has(key)));
}

/**
 * Whether two files' contents are the same apart from member order, reference versions and the root keys apply derives
 * (an endpoint's `x-aspec-versions`, a model's `migrations` history): a file another migration created on the target
 * carries its own derived values, the file a migration creates does not (merge-orders-03).
 */
export function sameAuthored(a: Json, b: Json): boolean {
  return same(authored(a), authored(b));
}

/** The node at a change path of a file, or `undefined` when the file or the node is absent. */
export function nodeOf(file: StateFile | undefined, path: string): Json | undefined {
  if (file === undefined || file.raw !== undefined) return undefined;
  const found = getNode({ root: file.content, context: contentContext(file), path });
  return found.ok ? found.value : undefined;
}

/** A reference written in `from` re-pointed for a file now at `to` whose targets moved by `follow`. */
function movedRef(ref: string, at: { from: string; to: string }, follow: (file: string) => string): string {
  const resolved = resolveReference(at.from, ref);
  if (!resolved.ok) return ref;
  const target = follow(resolved.file);
  if (at.from === at.to && target === resolved.file) return ref;
  const { fragment } = splitReference(ref);
  const path = relativeReference(at.to, target);
  return fragment === undefined ? path : `${path}#${fragment}`;
}

/** The value with every `$ref` re-pointed (`at.from` → `at.to` for the holding file, `follow` for the targets). */
export function rebaseRefs(value: Json, at: { from: string; to: string }, follow: (file: string) => string): Json {
  if (isJsonArray(value)) return value.map((item) => rebaseRefs(item, at, follow));
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([key, member]): readonly [string, Json] => [
      key,
      key === '$ref' && isString(member) ? movedRef(member, at, follow) : rebaseRefs(member, at, follow),
    ]),
  );
}
