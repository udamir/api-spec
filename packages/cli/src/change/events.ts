/**
 * What the target's migrations did since the base (AD §9.7 step 2): the migrations the target's inventory lists and the
 * base's does not, in merge order, read from the target commit, and the events they hold: file moves (root renames,
 * endpoints moved by a changed `x-aspec-endpoint`), key renames, and every node they touched (for attributing a conflict
 * to the target migration that caused it). Paths of the migration follow the moves and renames in order.
 */
import {
  ENDPOINT_KEY,
  endpointPath,
  endpointRoute,
  nameOfFile,
  treeFolderOf,
  type Layout,
  type Route,
} from '../layout/index.ts';
import { inventoryAt, migrationPath, parseMigration, type ChangeGroup, type Migration } from '../migrate/index.ts';
import { CHANGE_LISTS } from '../revision/index.ts';
import { formatPointer, parsePointer } from '../util/index.ts';
import { readFileAt, type GitContext } from '../vcs/index.ts';
import type { FileMove, TargetEvent } from './types.ts';

export interface TargetMigration {
  readonly tag: string;
  readonly migration: Migration;
}

/** The migrations the target merged since the base, in inventory order (a file that does not parse is skipped). */
export async function targetMigrations(
  git: GitContext,
  input: { readonly base: readonly string[]; readonly target: string },
): Promise<TargetMigration[]> {
  const known = new Set(input.base);
  const out: TargetMigration[] = [];
  for (const tag of (await inventoryAt(git, input.target)).filter((item) => !known.has(item))) {
    const bytes = await readFileAt(git, input.target, migrationPath(tag));
    const migration = bytes === undefined ? undefined : parseMigration(bytes).migration;
    if (migration !== undefined) out.push({ tag, migration });
  }
  return out;
}

/** The route a group writes into `x-aspec-endpoint`, when it writes a well-formed one. */
function routeSet(group: ChangeGroup): Route | undefined {
  const item = [...(group.update ?? []), ...(group.add ?? [])].find((change) => change.path === `/${ENDPOINT_KEY}`);
  if (item === undefined) return undefined;
  const route = endpointRoute({ [ENDPOINT_KEY]: item.value });
  return typeof route === 'object' ? route : undefined;
}

/** The place an endpoint moves to when a group sets its `x-aspec-endpoint` (`undefined`: it stays). */
function endpointMove(group: ChangeGroup, layout: Layout): string | undefined {
  const route = treeFolderOf(group.file, layout) === 'api' ? routeSet(group) : undefined;
  const name = nameOfFile(group.file);
  if (route === undefined || name === undefined) return undefined;
  const to = endpointPath(route, name, layout);
  return to === group.file ? undefined : to;
}

/** The events of a group's renames, and the file's name after them. */
function renameEvents(group: ChangeGroup, tag: string): { events: TargetEvent[]; file: string } {
  const events: TargetEvent[] = [];
  let file = group.file;
  for (const item of group.rename ?? []) {
    if (item.path === '') {
      events.push({ kind: 'move', from: file, to: item.to, tag });
      file = item.to;
    } else {
      const touch = { kind: 'touch' as const, file, path: item.path, tag };
      events.push(touch, { kind: 'key', file, path: item.path, to: item.to, tag });
    }
  }
  return { events, file };
}

function groupEvents(group: ChangeGroup, tag: string): TargetEvent[] {
  if (group.new === true || group.delete === true) return [{ kind: 'touch', file: group.file, path: '', tag }];
  const { events, file } = renameEvents(group, tag);
  for (const list of CHANGE_LISTS.filter((name) => name !== 'rename'))
    for (const item of group[list] ?? []) events.push({ kind: 'touch', file, path: item.path, tag });
  return events;
}

/** The events of the target's migrations, in order. */
export function targetEvents(migrations: readonly TargetMigration[], layout: Layout): TargetEvent[] {
  return migrations.flatMap(({ tag, migration }) => {
    const events = migration.changes.flatMap((group) => groupEvents(group, tag));
    const renamed = new Set(events.flatMap((event) => (event.kind === 'move' ? [event.from] : [])));
    const moves = migration.changes.flatMap((group): FileMove[] => {
      const to = renamed.has(group.file) || group.new === true ? undefined : endpointMove(group, layout);
      return to === undefined ? [] : [{ kind: 'move', from: group.file, to, tag }];
    });
    return [...events, ...moves];
  });
}

/** Where a file is after the events. */
export function followFile(events: readonly TargetEvent[], file: string): string {
  let current = file;
  for (const event of events) if (event.kind === 'move' && event.from === current) current = event.to;
  return current;
}

/** The raw segments of a change path. */
function segmentsOf(path: string): readonly string[] {
  /* v8 ignore next -- change paths are parsed pointers */
  return parsePointer(path) ?? [];
}

/** The segments of `path` with `prefix` renamed to `to`, when `prefix` is a non-empty prefix of (or equal to) `path`. */
function renamedSegments(path: readonly string[], prefix: readonly string[], to: string): string[] | undefined {
  if (prefix.length > path.length) return undefined;
  if (!prefix.every((segment, index) => path[index] === segment)) return undefined;
  return path.map((segment, index) => (index === prefix.length - 1 ? to : segment));
}

export interface Followed {
  readonly file: string;
  readonly path: string;
  /** Tags of the target migrations whose moves or renames changed the file or the path */
  readonly tags: readonly string[];
}

interface Cursor {
  file: string;
  segments: readonly string[];
  readonly tags: string[];
}

function step(cursor: Cursor, event: TargetEvent): void {
  if (event.kind === 'move' && event.from === cursor.file) {
    cursor.file = event.to;
    cursor.tags.push(event.tag);
  }
  if (event.kind !== 'key' || event.file !== cursor.file) return;
  const renamed = renamedSegments(cursor.segments, segmentsOf(event.path), event.to);
  if (renamed === undefined) return;
  cursor.segments = renamed;
  cursor.tags.push(event.tag);
}

/** Where a change path is after the events: the file follows moves, the path follows key renames of that file. */
export function followPath(events: readonly TargetEvent[], at: { file: string; path: string }): Followed {
  const cursor: Cursor = { file: at.file, segments: segmentsOf(at.path), tags: [] };
  for (const event of events) step(cursor, event);
  return { file: cursor.file, path: formatPointer(cursor.segments), tags: cursor.tags };
}

/** Whether two change paths overlap: one is the other or an ancestor of it. */
function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`) || a === '' || b === '';
}

/** The last target migration that touched the node at `file`/`path` (names after the events), if any. */
export function causedBy(events: readonly TargetEvent[], at: { file: string; path: string }): string | undefined {
  let found: string | undefined;
  for (const [index, event] of events.entries()) {
    if (event.kind !== 'touch') continue;
    const final = followPath(events.slice(index + 1), { file: event.file, path: event.path });
    if (final.file === at.file && overlaps(final.path, at.path)) found = event.tag;
  }
  return found;
}
