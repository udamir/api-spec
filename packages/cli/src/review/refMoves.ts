/**
 * References of a model file compared through the range's file moves (migrations-007): every resolvable `$ref` of a
 * side is rewritten as the head file writes it, with a renamed model file at its new path, so a reference the
 * cascade re-pointed to the moved file reads as the same target (at most a version move) instead of another file. A
 * history entry that only updates `$ref` values of a file its migration does not name was written by the cascade.
 */
import { relativeReference, resolveReference, type HistoryRecord } from '../revision/index.ts';
import type { Migration } from '../migrate/index.ts';
import { isJsonArray, isJsonObject, isString, objectFromEntries, type Json } from '../util/index.ts';

/** Where the references are read from and written as, and the moved model files (base path → head path). */
export interface RefFrame {
  readonly from: string;
  readonly to: string;
  readonly moved: ReadonlyMap<string, string>;
}

function rewrite(ref: string, frame: RefFrame): string {
  const resolved = resolveReference(frame.from, ref);
  if (!resolved.ok) return ref;
  const file = frame.moved.get(resolved.file) ?? resolved.file;
  return relativeReference(frame.to, file, resolved.pointer === '' ? undefined : resolved.pointer);
}

/** The value with every resolvable `$ref` written from `frame.to`, moved targets at their new path. */
export function withCanonicalRefs(value: Json, frame: RefFrame): Json {
  if (isJsonArray(value)) return value.map((item) => withCanonicalRefs(item, frame));
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([key, item]): [string, Json] => [
      key,
      key === '$ref' && isString(item) ? rewrite(item, frame) : withCanonicalRefs(item, frame),
    ]),
  );
}

/** A history entry that only updates `$ref` values. */
function referenceUpdatesOnly(record: HistoryRecord): boolean {
  const { update = [], add = [], remove = [], rename = [] } = record.entry;
  return (
    update.length > 0 &&
    add.length + remove.length + rename.length === 0 &&
    update.every((item) => item.path.endsWith('/$ref'))
  );
}

/** A history entry the cascade wrote: reference updates of a file the entry's migration does not name. */
export function isCascadeEntry(
  record: HistoryRecord,
  input: { files: readonly string[]; migration?: Migration },
): boolean {
  const { migration } = input;
  if (migration === undefined || !referenceUpdatesOnly(record)) return false;
  return !migration.changes.some((group) => input.files.includes(group.file));
}
