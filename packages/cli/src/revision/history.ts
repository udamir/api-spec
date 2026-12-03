/**
 * History entries (AD §5.1, §6.5): the `migrations` section of a model file maps every version to the entry that
 * produced it: the migration's tag, the `file`, and the change lists that turned the previous version into this one.
 * `init` writes `{ tag: BASELINE, note }`; a file created by a migration starts with `{ tag, file, new: true }` (with
 * `from` for a copy). Entries are forward-only and in sequence: each key is the next revision or the next major version
 * of the previous key, starting at `v1.0`.
 */
import { childPointer, getProp, isJsonObject, optional, type Json, type JsonObject } from '../util/index.ts';
import {
  changeListsJson,
  optionalString,
  parseChangeLists,
  sortProblems,
  unknownFields,
  type ChangeLists,
  type StructureProblem,
} from './changes.ts';
import { BASE_VERSION, compareVersions, formatVersion, isSuccessor, parseVersion, type Version } from './version.ts';

/** The reserved tag of `init` (AD §6.1). */
export const BASELINE_TAG = 'BASELINE';

/** The section that holds a model file's history. */
export const HISTORY_KEY = 'migrations';

export interface HistoryEntry extends ChangeLists {
  readonly tag: string;
  readonly note?: string;
  readonly file?: string;
  readonly new?: true;
  readonly from?: string;
}

export interface HistoryRecord {
  readonly version: string;
  readonly entry: HistoryEntry;
}

/** History records in version order. */
export type History = readonly HistoryRecord[];

const ENTRY_FIELDS = ['tag', 'note', 'file', 'new', 'from', 'rename', 'remove', 'update', 'add'];

interface Parts {
  readonly tag?: string;
  readonly note?: string;
  readonly file?: string;
  readonly from?: string;
}

function stringParts(object: JsonObject, pointer: string, problems: StructureProblem[]): Parts {
  const read = (key: string): string | undefined => {
    const result = optionalString(object, key, pointer);
    if (result.problem !== undefined) problems.push(result.problem);
    return result.value;
  };
  return {
    ...optional('tag', read('tag')),
    ...optional('note', read('note')),
    ...optional('file', read('file')),
    ...optional('from', read('from')),
  };
}

function isNew(object: JsonObject, pointer: string, problems: StructureProblem[]): boolean {
  const flag = getProp(object, 'new');
  if (flag !== undefined && flag !== true) problems.push({ pointer: childPointer(pointer, 'new'), code: 'bad-type' });
  return flag === true;
}

/** One entry at `pointer`; `undefined` (with problems) when it is not usable. */
export function parseHistoryEntry(
  value: Json,
  pointer: string,
): { readonly entry?: HistoryEntry; readonly problems: readonly StructureProblem[] } {
  if (!isJsonObject(value)) return { problems: [{ pointer, code: 'not-object' }] };
  const problems = unknownFields(value, ENTRY_FIELDS, pointer);
  const parts = stringParts(value, pointer, problems);
  const created = isNew(value, pointer, problems);
  const { lists, problems: listProblems } = parseChangeLists(value, pointer);
  problems.push(...listProblems);
  if (parts.tag === undefined && getProp(value, 'tag') === undefined)
    problems.push({ pointer: childPointer(pointer, 'tag'), code: 'missing-field' });
  if (parts.tag === undefined) return { problems };
  return { entry: { ...parts, tag: parts.tag, ...(created ? { new: true } : {}), ...lists }, problems };
}

function sequenceProblems(
  records: readonly (HistoryRecord & { readonly parsed: Version })[],
  pointer: string,
): StructureProblem[] {
  const problems: StructureProblem[] = [];
  const first = records[0];
  if (first !== undefined && first.version !== BASE_VERSION)
    problems.push({ pointer: childPointer(pointer, first.version), code: 'first-version' });
  records.slice(1).forEach((record, index) => {
    const previous = records[index];
    if (previous !== undefined && !isSuccessor(previous.parsed, record.parsed))
      problems.push({ pointer: childPointer(pointer, record.version), code: 'history-sequence' });
  });
  return problems;
}

/** The history at `pointer` (the `migrations` value of a model file), sorted by version, with structure problems. */
export function parseHistory(
  value: Json,
  pointer: string,
): { readonly history: History; readonly problems: readonly StructureProblem[] } {
  if (!isJsonObject(value)) return { history: [], problems: [{ pointer, code: 'not-object' }] };
  const problems: StructureProblem[] = [];
  const records: (HistoryRecord & { readonly parsed: Version })[] = [];
  for (const [version, raw] of Object.entries(value)) {
    const parsed = parseVersion(version);
    const at = childPointer(pointer, version);
    if (parsed === undefined) {
      problems.push({ pointer: at, code: 'bad-version-key' });
      continue;
    }
    const result = parseHistoryEntry(raw, at);
    problems.push(...result.problems);
    if (result.entry !== undefined) records.push({ version: formatVersion(parsed), entry: result.entry, parsed });
  }
  records.sort((a, b) => compareVersions(a.parsed, b.parsed));
  problems.push(...sequenceProblems(records, pointer));
  return { history: records.map(({ version, entry }) => ({ version, entry })), problems: sortProblems(problems) };
}

/** The JSON form of one entry. */
export function historyEntryJson(entry: HistoryEntry): JsonObject {
  return {
    tag: entry.tag,
    ...optional('note', entry.note),
    ...optional('file', entry.file),
    ...(entry.new === true ? { new: true } : {}),
    ...optional('from', entry.from),
    ...changeListsJson(entry),
  };
}

/** The JSON form of a history (the `migrations` value). */
export function historyJson(history: History): JsonObject {
  const out: Record<string, Json> = {};
  for (const record of history) out[record.version] = historyEntryJson(record.entry);
  return out;
}

/** The `init` entry: `{ tag: BASELINE, note }` (AD §5.1). */
export function baselineEntry(note: string): HistoryEntry {
  return { tag: BASELINE_TAG, note };
}

/** The version a history ends at, or `undefined` for an empty history. */
export function latestVersion(history: History): string | undefined {
  return history.at(-1)?.version;
}
