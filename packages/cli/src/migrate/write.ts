/**
 * Writing migration files (MCD §3 principle 6): canonical form (AD §5.7, no header: the migration is authored), and for
 * an existing file comment-preserving AST edits, so every comment stays with the node it describes. The edits are the
 * smallest set of `set`, `insert` and `delete` operations that turn the file's value into the new one.
 */
import { editCanonical, writeCanonical } from '../normalize/index.ts';
import { changeListsJson } from '../revision/index.ts';
import {
  childPointer,
  deepEqualOrdered,
  getProp,
  isJsonArray,
  isJsonObject,
  optional,
  type Json,
  type JsonObject,
  zip,
} from '../util/index.ts';
import type { YamlEdit } from '../yaml/index.ts';
import { parseYaml } from '../yaml/index.ts';
import type { ChangeGroup, ConflictBlock, Migration, Resolution } from './types.ts';

function groupJson(group: ChangeGroup): JsonObject {
  return {
    file: group.file,
    ...(group.new === true ? { new: true } : {}),
    ...optional('from', group.from),
    ...optional('content', group.content),
    ...(group.delete === true ? { delete: true } : {}),
    ...changeListsJson(group),
    ...optional('note', group.note),
  };
}

function conflictJson(block: ConflictBlock): JsonObject {
  return {
    id: block.id,
    kind: block.kind,
    file: block.file,
    path: block.path,
    change: { group: block.change.group, list: block.change.list, index: block.change.index },
    ...optional('base', block.base),
    ...optional('target', block.target),
    ...optional('migration', block.migration),
    ...optional('targetMigration', block.targetMigration),
    ...optional('endpoints', block.endpoints),
    ...optional('note', block.note),
  };
}

function resolutionJson(resolution: Resolution): JsonObject {
  return {
    id: resolution.id,
    kind: resolution.kind,
    file: resolution.file,
    path: resolution.path,
    take: resolution.take,
    ...optional('value', resolution.value),
    ...optional('targetMigration', resolution.targetMigration),
    ...optional('note', resolution.note),
  };
}

/** The JSON value of a migration. */
export function migrationJson(migration: Migration): JsonObject {
  return {
    migration: migration.migration,
    tag: migration.tag,
    title: migration.title,
    ...optional('base', migration.base),
    changes: migration.changes.map(groupJson),
    ...(migration.conflict === undefined ? {} : { conflict: migration.conflict.map(conflictJson) }),
    ...(migration.resolutions === undefined ? {} : { resolutions: migration.resolutions.map(resolutionJson) }),
  };
}

function objectEdits(before: JsonObject, after: JsonObject, pointer: string): YamlEdit[] {
  const removed = Object.keys(before)
    .filter((key) => getProp(after, key) === undefined)
    .map((key): YamlEdit => ({ op: 'delete', pointer: childPointer(pointer, key) }));
  const changed = Object.entries(after).flatMap(([key, value]): YamlEdit[] => {
    const old = getProp(before, key);
    const at = childPointer(pointer, key);
    return old === undefined ? [{ op: 'insert', pointer: at, value }] : diffEdits(old, value, at);
  });
  return [...removed, ...changed];
}

function arrayEdits(before: readonly Json[], after: readonly Json[], pointer: string): YamlEdit[] {
  const common = Math.min(before.length, after.length);
  const changed = zip(before, after).flatMap(([old, value], index) =>
    diffEdits(old, value, childPointer(pointer, index)),
  );
  const appended = after
    .slice(common)
    .map((value): YamlEdit => ({ op: 'insert', pointer: childPointer(pointer, '-'), value }));
  const dropped = before
    .slice(common)
    .map((_, offset): YamlEdit => ({ op: 'delete', pointer: childPointer(pointer, before.length - 1 - offset) }));
  return [...changed, ...appended, ...dropped];
}

/** The smallest edits that turn `before` into `after` at `pointer`: members and elements recursively, values replaced. */
export function diffEdits(before: Json, after: Json, pointer = ''): YamlEdit[] {
  if (deepEqualOrdered(before, after)) return [];
  if (isJsonObject(before) && isJsonObject(after)) return objectEdits(before, after, pointer);
  if (isJsonArray(before) && isJsonArray(after)) return arrayEdits(before, after, pointer);
  return [{ op: 'set', pointer, value: after }];
}

/**
 * The text of a migration file: canonical text for a new file; for an existing file (`previous`), the previous text
 * edited in place so its comments survive. A previous text that does not parse is replaced.
 */
export function writeMigration(migration: Migration, previous?: string): string {
  const value = migrationJson(migration);
  if (previous === undefined) return writeCanonical(value, 'migration');
  const parsed = parseYaml(previous);
  if (!parsed.ok) return writeCanonical(value, 'migration');
  const edited = editCanonical(previous, diffEdits(parsed.value, value), 'migration');
  /* v8 ignore next -- the edits are computed from this very text, so every pointer they name exists */
  return edited.ok ? edited.text : writeCanonical(value, 'migration');
}
