/**
 * Reading and validating migration files (AD §6.2, §6.6, RV-013; MCD §6). Every structural condition of RV-013 is
 * checked here: the file shape, groups without `file`, unknown lists and fields, one node in two lists of a group, a
 * root change other than a file rename, `new` with `delete`, a `delete` group with lists, a new file without exactly
 * one of `content` and `from`, malformed paths and files, and the derived values visible without the tree (version
 * fragments in `$ref`, `x-aspec-versions`, supersede links, the root index, the inventory). Derived values that need
 * the tree are checked by a hook the caller passes. RV-004 checks the tag.
 */
import { createFinding, createRuleRegistry, type Finding, type SourceRange } from '../report/index.ts';
import {
  CHANGE_LISTS,
  RV_RULES,
  optionalString,
  parseChangeLists,
  referenceVersion,
  unknownFields,
  type ChangeLists,
  type ProblemCode,
} from '../revision/index.ts';
import { hasGitSegment } from '../layout/index.ts';
import { isRepoPath } from '../store/index.ts';
import { parseSelector } from '../paths/index.ts';
import {
  childPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  optional,
  getAtPointer,
  parsePointer,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { parseYamlBytes } from '../yaml/index.ts';
import { parseConflicts, parseResolutions } from './conflicts.ts';
import type { ChangeGroup, Migration } from './types.ts';

/** RV-013 problem codes (each is a message template of RV-013). */
export type MigrationProblemCode =
  | ProblemCode
  | 'schema'
  | 'bad-file'
  | 'two-lists'
  | 'root-change'
  | 'new-with-delete'
  | 'delete-with-lists'
  | 'new-without-source'
  | 'content-without-new'
  | 'derived-value'
  | 'version-fragment'
  | 'bad-conflict'
  | 'bad-resolution'
  | 'duplicate-id';

export interface MigrationProblem {
  readonly pointer: string;
  readonly code: MigrationProblemCode;
}

/** Tree-aware derived-value check (AD §6.2 "No derived values"), supplied by the apply engine. */
export type DerivedValueHook = (group: ChangeGroup, index: number) => readonly MigrationProblem[];

export interface ParseMigrationOptions {
  /** Repository path of the file (finding locations) */
  readonly file?: string;
  readonly derived?: DerivedValueHook;
}

export interface ParsedMigration {
  /** The migration, when the file has no RV-013 finding and no YAML finding */
  readonly migration?: Migration;
  readonly findings: readonly Finding[];
  /** The parsed value and its ranges, for comment-preserving writes and finding locations */
  readonly value: Json;
  readonly ranges: ReadonlyMap<string, SourceRange>;
}

const TOP_FIELDS = ['migration', 'tag', 'title', 'base', 'changes', 'conflict', 'resolutions'];
const GROUP_FIELDS = ['file', 'new', 'from', 'content', 'delete', 'note', ...CHANGE_LISTS];
/** Endpoint markers apply derives (AD §6.2): never written by a migration. */
const DERIVED_MARKERS: ReadonlySet<string> = new Set([
  'x-aspec-versions',
  'x-aspec-superseded-by',
  'x-aspec-supersedes',
]);
const ROOT_INDEX: ReadonlySet<string> = new Set(['paths', 'webhooks']);
const RULES = createRuleRegistry(RV_RULES);

type Problems = MigrationProblem[];

function requireString(object: JsonObject, key: string, problems: Problems): string | undefined {
  const value = getProp(object, key);
  if (isString(value) && value !== '') return value;
  problems.push({ pointer: `/${key}`, code: value === undefined ? 'missing-field' : 'bad-type' });
  return undefined;
}

function flag(group: JsonObject, key: 'new' | 'delete', at: string, problems: Problems): boolean {
  const value = getProp(group, key);
  if (value !== undefined && value !== true) problems.push({ pointer: childPointer(at, key), code: 'bad-type' });
  return value === true;
}

/** A path segment that looks like a selector must be one. */
function validPath(path: string): boolean {
  const segments = parsePointer(path);
  return (
    segments !== undefined &&
    segments.every((segment) => !segment.startsWith('[') || parseSelector(segment) !== undefined)
  );
}

interface Located {
  readonly list: (typeof CHANGE_LISTS)[number];
  readonly path: string;
  readonly pointer: string;
}

function itemsOf(lists: ChangeLists, at: string): Located[] {
  return CHANGE_LISTS.flatMap((list) =>
    (lists[list] ?? []).map((item, index) => ({
      list,
      path: item.path,
      pointer: childPointer(childPointer(at, list), index),
    })),
  );
}

function itemProblems(item: Located): Problems {
  const bad: Problems = validPath(item.path) ? [] : [{ pointer: childPointer(item.pointer, 'path'), code: 'bad-path' }];
  return item.path === '' && item.list !== 'rename' ? [...bad, { pointer: item.pointer, code: 'root-change' }] : bad;
}

function listProblems(lists: ChangeLists, at: string): Problems {
  const items = itemsOf(lists, at);
  const firstList = new Map<string, string>();
  for (const item of items) if (!firstList.has(item.path)) firstList.set(item.path, item.list);
  const twice = items.filter((item) => firstList.get(item.path) !== item.list);
  return [
    ...items.flatMap(itemProblems),
    ...twice.map((item): MigrationProblem => ({ pointer: item.pointer, code: 'two-lists' })),
  ];
}

function renameTargets(lists: ChangeLists, at: string): Problems {
  return (lists.rename ?? []).flatMap((item, index): Problems => {
    const bad = item.path === '' ? !isTreeFilePath(item.to) : item.to === '';
    return bad
      ? [{ pointer: childPointer(childPointer(childPointer(at, 'rename'), index), 'to'), code: 'bad-file' }]
      : [];
  });
}

/** A path a change may name: canonical, and no `.git` segment in any case (git would not track the file). */
function isTreeFilePath(path: string): boolean {
  return isRepoPath(path) && !hasGitSegment(path);
}

/** Version fragments in `$ref` values of a migration value (MCD §6: apply appends the current version). */
export function versionFragments(value: Json, pointer: string): Problems {
  if (isJsonArray(value)) return value.flatMap((item, index) => versionFragments(item, childPointer(pointer, index)));
  if (!isJsonObject(value)) return [];
  const ref = getProp(value, '$ref');
  const own: Problems =
    isString(ref) && referenceVersion(ref) !== undefined
      ? [{ pointer: childPointer(pointer, '$ref'), code: 'version-fragment' }]
      : [];
  return [
    ...own,
    ...Object.entries(value).flatMap(([key, item]) =>
      key === '$ref' ? [] : versionFragments(item, childPointer(pointer, key)),
    ),
  ];
}

function derivedPaths(group: { readonly file: string; readonly lists: ChangeLists }, at: string): Problems {
  return CHANGE_LISTS.flatMap((list) =>
    (group.lists[list] ?? []).flatMap((item, index): Problems => {
      const first = parsePointer(item.path)?.[0] ?? '';
      const derived = DERIVED_MARKERS.has(first) || (group.file === 'openapi.yaml' && ROOT_INDEX.has(first));
      return derived
        ? [{ pointer: childPointer(childPointer(childPointer(at, list), index), 'path'), code: 'derived-value' }]
        : [];
    }),
  );
}

function valueFragments(group: JsonObject, at: string): Problems {
  const content = getProp(group, 'content');
  const fromContent = content === undefined ? [] : versionFragments(content, childPointer(at, 'content'));
  const fromItems = (['update', 'add'] as const).flatMap((list) => {
    const items = getProp(group, list);
    if (!isJsonArray(items)) return [];
    return items.flatMap((item, index) => {
      const pointer = childPointer(childPointer(childPointer(at, list), index), 'value');
      return versionFragments(getAtPointer(item, '/value') ?? null, pointer);
    });
  });
  const markers = isJsonObject(content) ? Object.keys(content).filter((key) => DERIVED_MARKERS.has(key)) : [];
  return [
    ...fromContent,
    ...fromItems,
    ...markers.map((key): MigrationProblem => ({
      pointer: childPointer(childPointer(at, 'content'), key),
      code: 'derived-value',
    })),
  ];
}

/** The group shapes AD §6.2 allows: lists; `new: true` with exactly one of `content` and `from`; `delete: true` alone. */
function shapeProblems(
  group: JsonObject,
  parts: { readonly created: boolean; readonly deleted: boolean },
  at: string,
): Problems {
  const source = ['content', 'from'].filter((key) => getProp(group, key) !== undefined).length;
  const lists = CHANGE_LISTS.some((list) => getProp(group, list) !== undefined);
  const rules: readonly (readonly [boolean, MigrationProblemCode])[] = [
    [parts.created && parts.deleted, 'new-with-delete'],
    [parts.deleted && (lists || source > 0), 'delete-with-lists'],
    [parts.created && source !== 1, 'new-without-source'],
    [!parts.created && source > 0, 'content-without-new'],
  ];
  return rules.filter(([broken]) => broken).map(([, code]) => ({ pointer: at, code }));
}

function fileOf(group: JsonObject, key: 'file' | 'from', at: string, problems: Problems): string | undefined {
  const value = getProp(group, key);
  if (value === undefined) {
    if (key === 'file') problems.push({ pointer: childPointer(at, key), code: 'missing-field' });
    return undefined;
  }
  if (isString(value) && isTreeFilePath(value) && !value.startsWith('migrations/') && value !== 'migrations.yaml')
    return value;
  problems.push({ pointer: childPointer(at, key), code: isString(value) ? 'bad-file' : 'bad-type' });
  return undefined;
}

/** One group at `/changes/<index>`. */
export function parseGroup(
  value: Json,
  index: number,
): { readonly group?: ChangeGroup; readonly problems: readonly MigrationProblem[] } {
  const at = childPointer('/changes', index);
  if (!isJsonObject(value)) return { problems: [{ pointer: at, code: 'not-object' }] };
  const problems: Problems = [...unknownFields(value, GROUP_FIELDS, at)];
  const file = fileOf(value, 'file', at, problems);
  const from = fileOf(value, 'from', at, problems);
  const note = optionalString(value, 'note', at);
  if (note.problem !== undefined) problems.push(note.problem);
  const created = flag(value, 'new', at, problems);
  const deleted = flag(value, 'delete', at, problems);
  const parsed = parseChangeLists(value, at);
  problems.push(...parsed.problems, ...listProblems(parsed.lists, at), ...renameTargets(parsed.lists, at));
  problems.push(...shapeProblems(value, { created, deleted }, at), ...valueFragments(value, at));
  if (file === undefined) return { problems };
  problems.push(...derivedPaths({ file, lists: parsed.lists }, at));
  const content = getProp(value, 'content');
  const group: ChangeGroup = {
    file,
    ...(created ? { new: true } : {}),
    ...optional('from', from),
    ...optional('content', content),
    ...(deleted ? { delete: true } : {}),
    ...optional('note', note.value),
    ...parsed.lists,
  };
  return { group, problems };
}

function changesOf(value: JsonObject, problems: Problems, derived: DerivedValueHook | undefined): ChangeGroup[] {
  const changes = getProp(value, 'changes');
  if (!isJsonArray(changes)) {
    problems.push({ pointer: '/changes', code: changes === undefined ? 'missing-field' : 'not-list' });
    return [];
  }
  return changes.flatMap((item, index) => {
    const parsed = parseGroup(item, index);
    problems.push(...parsed.problems);
    if (parsed.group === undefined) return [];
    problems.push(...(derived?.(parsed.group, index) ?? []));
    return [parsed.group];
  });
}

/** A migration value (the parsed file) with every RV-013 problem, sorted by pointer. */
export function parseMigrationValue(
  value: Json,
  derived?: DerivedValueHook,
): { readonly migration?: Migration; readonly problems: readonly MigrationProblem[] } {
  if (!isJsonObject(value)) return { problems: [{ pointer: '', code: 'not-object' }] };
  const problems: Problems = [...unknownFields(value, TOP_FIELDS, '')];
  const migration = requireString(value, 'migration', problems);
  const tag = requireString(value, 'tag', problems);
  const title = requireString(value, 'title', problems);
  const base = optionalString(value, 'base', '');
  if (base.problem !== undefined) problems.push(base.problem);
  const changes = changesOf(value, problems, derived);
  const conflict = parseConflicts(getProp(value, 'conflict'), problems);
  const resolutions = parseResolutions(getProp(value, 'resolutions'), problems);
  const sorted = sortCodePoint(problems, (problem) => `${problem.pointer}\0${problem.code}`);
  if (sorted.length > 0 || migration === undefined || tag === undefined || title === undefined)
    return { problems: sorted };
  return {
    migration: {
      migration,
      tag,
      title,
      ...optional('base', base.value),
      changes,
      ...optional('conflict', conflict),
      ...optional('resolutions', resolutions),
    },
    problems: [],
  };
}

const TEMPLATES: ReadonlySet<string> = new Set(Object.keys(RULES.require('RV-013').templates));

/** The RV-013 finding of a problem, located in the file. */
export function migrationFinding(
  problem: MigrationProblem,
  at: { readonly file: string | undefined; readonly ranges: ReadonlyMap<string, SourceRange> },
): Finding {
  return createFinding(RULES.require('RV-013'), {
    template: TEMPLATES.has(problem.code) ? problem.code : 'schema',
    pointer: problem.pointer,
    ...optional('file', at.file),
    ...optional('range', at.ranges.get(problem.pointer)),
  });
}

/** Parses and validates a migration file: YAML findings (IN rules), then RV-013 findings with their ranges. */
export function parseMigration(input: string | Uint8Array, options: ParseMigrationOptions = {}): ParsedMigration {
  const bytes = isString(input) ? new TextEncoder().encode(input) : input;
  const parsed = parseYamlBytes(bytes, { ...optional('file', options.file) });
  if (!parsed.ok) return { findings: parsed.findings, value: parsed.value, ranges: parsed.ranges };
  const result = parseMigrationValue(parsed.value, options.derived);
  const at = { file: options.file, ranges: parsed.ranges };
  const findings = result.problems.map((problem) => migrationFinding(problem, at));
  return { ...optional('migration', result.migration), findings, value: parsed.value, ranges: parsed.ranges };
}
