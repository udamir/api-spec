/**
 * The replay of AD §9.7 steps 2 and 3: every change of the migration, its paths rewritten through the target's moves
 * and renames, is replayed against the target's tree with the value at the old base as its precondition. Two states
 * advance side by side: the old base with the migration's own changes (the preconditions) and the target with the
 * changes that applied. Changes already on the target are dropped (R3); conflicts stay in the migration, each with a
 * stable id, its three values, the target migration that caused it and the endpoints it reaches.
 */
import { buildGraph, reach } from '../graph/index.ts';
import { endpointRoute, formatRoute, type Layout, type Route } from '../layout/index.ts';
import {
  applyChange,
  applyGroups,
  contentContext,
  replayLists,
  type BaseTree,
  type ChangeGroup,
  type Migration,
  type StateFile,
} from '../migrate/index.ts';
import { CHANGE_LISTS, type ChangeListName } from '../revision/index.ts';
import { optional, parsePointer, sortCodePoint, type Json } from '../util/index.ts';
import { renamedPath, replayItem } from './classify.ts';
import { buildChanges, emptyLists, headOf, type BlockSeed, type Draft, type GroupHead, type Item } from './draft.ts';
import { causedBy, followFile, followPath } from './events.ts';
import { conflictId } from './ids.ts';
import { nodeOf, rebaseRefs, same, sameAuthored } from './nodes.ts';
import type { PendingConflict, Replayed, ReplayNote, TargetEvent } from './types.ts';

export interface ReplayInput {
  /** The migration as it applies on the old base */
  readonly migration: Migration;
  readonly base: BaseTree;
  readonly target: BaseTree;
  readonly events: readonly TargetEvent[];
  readonly layout: Layout;
}

/** Files whose bytes differ between the base and the target (target names). */
function changedFiles(base: BaseTree, target: BaseTree): ReadonlySet<string> {
  const out = new Set<string>();
  for (const [path, bytes] of target.files) {
    const before = base.files.get(path);
    if (before === undefined || before.length !== bytes.length || before.some((byte, at) => byte !== bytes[at]))
      out.add(path);
  }
  return out;
}

class Run {
  readonly input: ReplayInput;
  /** The old base with the migration's changes so far (names before the target's moves) */
  readonly ours: Map<string, StateFile>;
  /** The target with the changes that applied so far */
  readonly theirs: Map<string, StateFile>;
  readonly drafts: Draft[] = [];
  readonly seeds = new Map<string, BlockSeed>();
  readonly notes: ReplayNote[] = [];
  readonly changed: ReadonlySet<string>;
  private reached: ReadonlyMap<string, readonly string[]> | undefined;

  constructor(input: ReplayInput) {
    this.input = input;
    this.ours = new Map(input.base.state);
    this.theirs = new Map(input.target.state);
    this.changed = changedFiles(input.base, input.target);
  }

  readonly follow = (file: string): string => followFile(this.input.events, file);

  /** Routes of the endpoints that reach a file on the target (the file's own route for an endpoint). */
  endpoints(file: string): string[] {
    const tree = this.input.target.tree;
    this.reached ??= reach(tree, buildGraph(tree));
    const files = [file, ...(this.reached.get(file) ?? [])];
    const routes = files.flatMap((path) => {
      const route = tree.files.get(path)?.route;
      return route === undefined ? [] : [formatRoute(route)];
    });
    return sortCodePoint([...new Set(routes)]);
  }

  /** Records a conflict and returns its id (unique: a repeat of kind, file and path gets an ordinal). */
  conflict(pending: PendingConflict): string {
    let id = conflictId(pending);
    for (let ordinal = 2; this.seeds.has(id); ordinal++) id = conflictId(pending, ordinal);
    const tag = causedBy(this.input.events, { file: pending.file, path: pending.path });
    const endpoints = this.endpoints(pending.file);
    this.seeds.set(id, {
      id,
      ...pending,
      ...optional('targetMigration', tag),
      ...(endpoints.length === 0 ? {} : { endpoints }),
    });
    return id;
  }

  note(note: ReplayNote): void {
    this.notes.push(note);
  }
}

interface Names {
  /** The file as the migration names it (old base side) */
  ours: string;
  /** The file on the target */
  theirs: string;
}

function setContent(state: Map<string, StateFile>, path: string, content: Json): void {
  const file = state.get(path);
  /* v8 ignore next -- content is set only on a file a change was just applied to */
  if (file === undefined) return;
  state.set(path, { ...file, content });
}

function moveFile(state: Map<string, StateFile>, from: string, to: string): void {
  const file = state.get(from);
  /* v8 ignore next -- the old base has every file the migration moves, and the target moves only files it has */
  if (file === undefined) return;
  state.delete(from);
  state.set(to, file);
}

/** Applies an item to the old-base side and returns the node before it. */
function advanceOurs(run: Run, names: Names, change: { list: ChangeListName; item: Item }): Json | undefined {
  const file = run.ours.get(names.ours);
  const before = nodeOf(file, change.item.path);
  /* v8 ignore next -- the migration applies on its old base, so the file of every change exists there */
  if (file === undefined) return before;
  const result = applyChange(file.content, contentContext(file), change);
  /* v8 ignore next -- the migration applies on its old base in this order (root renames move the file instead) */
  if (result.ok) setContent(run.ours, names.ours, result.value);
  return before;
}

/** An item rewritten for the target: path through the renames, references through the moves. */
function rewritten(run: Run, names: Names, item: Item): { item: Item; tags: readonly string[] } {
  const followed = followPath(run.input.events, { file: names.ours, path: item.path });
  const at = { from: names.ours, to: names.theirs };
  const value = item.value === undefined ? {} : { value: rebaseRefs(item.value, at, run.follow) };
  return { item: { ...item, path: followed.path, ...value }, tags: followed.tags };
}

/** A root rename (`rename ""`): the file moves on both sides, unless the target lacks it or has the new name. */
function replayMove(run: Run, names: Names, at: { draft: Draft; item: Item }): void {
  /* v8 ignore next -- rename items have a new name */
  const to = at.item.to ?? '';
  const sides = { ours: run.ours.get(names.ours), theirs: run.theirs.get(names.theirs), there: run.theirs.get(to) };
  const outcome = moveOutcome(names, sides);
  moveFile(run.ours, names.ours, to);
  names.ours = to;
  if (outcome === 'already') {
    run.note({ case: 'R3', file: to, path: '', list: 'rename' });
    names.theirs = to;
    return;
  }
  if (outcome === 'apply') {
    moveFile(run.theirs, names.theirs, to);
    names.theirs = to;
  }
  const key = outcome === 'apply' ? {} : { key: moveConflict(run, { kind: outcome, file: names.theirs }, sides) };
  at.draft.lists.rename.push({ item: at.item, ...key });
}

function lastSegment(path: string): string | undefined {
  return parsePointer(path)?.at(-1);
}

/** A key rename whose key the target renamed too: to the same name it is R3, to another name K1. */
function renamedTwice(run: Run, names: Names, at: { draft: Draft; item: Item; before: Json | undefined }): void {
  /* v8 ignore next -- rename items have a new name */
  const to = at.item.to ?? '';
  if (lastSegment(at.item.path) === to) {
    run.note({ case: 'R3', file: names.theirs, path: at.item.path, list: 'rename' });
    return;
  }
  const key = run.conflict({
    kind: 'K1',
    file: names.theirs,
    path: renamedPath(at.item.path, to),
    ...optional('migration', at.before),
    note: 'the target renamed the key',
  });
  at.draft.lists.rename.push({ item: at.item, key });
}

type MoveSides = Record<'ours' | 'theirs' | 'there', StateFile | undefined>;

/**
 * A root rename on the target: already there when the target has the same file at the new path; K2 when the target
 * removed the file; K1 when the target moved it elsewhere or has another file at the new path; else applied.
 */
function moveOutcome(names: Names, sides: MoveSides): 'apply' | 'already' | 'K1' | 'K2' {
  const { ours, theirs, there } = sides;
  if (there !== undefined && same(there.content, ours?.content)) return 'already';
  if (theirs === undefined) return 'K2';
  return there === undefined && names.ours === names.theirs ? 'apply' : 'K1';
}

function moveConflict(run: Run, at: { kind: 'K1' | 'K2'; file: string }, sides: MoveSides): string {
  const target = sides.there ?? sides.theirs;
  return run.conflict({
    ...at,
    path: '',
    ...optional('base', sides.ours?.content),
    ...optional('target', target?.content),
  });
}

interface Applied {
  readonly names: Names;
  readonly list: ChangeListName;
  readonly item: Item;
  readonly original: Item;
  readonly tags: readonly string[];
}

function noteApplied(run: Run, at: Applied): void {
  const moved = at.names.ours !== at.names.theirs || at.item.path !== at.original.path;
  const note = { file: at.names.theirs, path: at.item.path, list: at.list };
  if (moved) {
    const from = { file: at.names.ours, path: at.original.path };
    run.note({ ...note, case: 'R2', from, ...optional('targetMigration', at.tags.at(-1)) });
  } else run.note({ ...note, case: run.changed.has(at.names.theirs) ? 'R4' : 'R1' });
}

/** One item of a group: replayed on the target, kept, dropped (R3) or kept as a conflict. */
function replayChange(run: Run, names: Names, at: { draft: Draft; list: ChangeListName; original: Item }): void {
  const { item, tags } = rewritten(run, names, at.original);
  if (at.list === 'rename' && item.path === '') return replayMove(run, names, { draft: at.draft, item });
  const before = advanceOurs(run, names, { list: at.list, item: at.original });
  if (at.list === 'rename' && lastSegment(item.path) !== lastSegment(at.original.path))
    return renamedTwice(run, names, { draft: at.draft, item, before });
  const outcome = replayItem({ file: run.theirs.get(names.theirs), list: at.list, item, before });
  if (outcome.kind === 'already') {
    run.note({ case: 'R3', file: names.theirs, path: item.path, list: at.list });
    return;
  }
  if (outcome.kind === 'conflict') {
    at.draft.lists[at.list].push({ item, key: run.conflict({ ...outcome.conflict, file: names.theirs }) });
    return;
  }
  setContent(run.theirs, names.theirs, outcome.content);
  at.draft.lists[at.list].push({ item });
  noteApplied(run, { names, list: at.list, item, original: at.original, tags });
}

function replayGroupLists(run: Run, group: ChangeGroup, at: { draft: Draft; names: Names }): void {
  for (const list of CHANGE_LISTS)
    for (const original of group[list] ?? []) replayChange(run, at.names, { draft: at.draft, list, original });
}

/** Advances the old-base side by an item of a group kept whole: a root rename moves the file there. */
function advanceWhole(run: Run, names: Names, change: { list: ChangeListName; item: Item }): void {
  if (change.list !== 'rename' || change.item.path !== '') {
    advanceOurs(run, names, change);
    return;
  }
  /* v8 ignore next -- rename items have a new name */
  const to = change.item.to ?? '';
  moveFile(run.ours, names.ours, to);
  names.ours = to;
}

/** A group whose file is decided as a whole (a conflict on `new`, or R3): its items advance only the old-base side. */
function keepWhole(run: Run, group: ChangeGroup, at: { draft: Draft; names: Names }): void {
  for (const list of CHANGE_LISTS)
    for (const original of group[list] ?? []) {
      const { item } = rewritten(run, at.names, original);
      advanceWhole(run, at.names, { list, item: original });
      at.draft.lists[list].push({ item });
    }
}

/** The file a `new` group creates, made on a side by the apply engine (content, or a copy with references re-based). */
function created(state: ReadonlyMap<string, StateFile>, head: GroupHead, layout: Layout): StateFile | undefined {
  const migration = { migration: 'replay', tag: 'replay', title: '', changes: [{ ...head, new: true as const }] };
  const result = applyGroups({ base: state, migration, file: 'replay', layout });
  /* v8 ignore next -- the group made its file on the old base, and the target has its source and not the file */
  return result.findings.length > 0 ? undefined : result.state.get(head.file);
}

function routeOf(file: StateFile): Route | undefined {
  if (file.kind !== 'endpoint') return undefined;
  const route = endpointRoute(file.content);
  /* v8 ignore next -- a file classified as an endpoint has a well-formed route */
  return typeof route === 'object' ? route : undefined;
}

/** The target's endpoint with a route, when one exists. */
function endpointAt(run: Run, route: Route): readonly [string, StateFile] | undefined {
  const key = formatRoute(route);
  for (const [path, file] of run.theirs) {
    const other = routeOf(file);
    if (other !== undefined && formatRoute(other) === key) return [path, file];
  }
  return undefined;
}

/** The file a `new` group leaves: the created file with the group's lists applied (the created file when they fail). */
function finalOf(file: StateFile, group: ChangeGroup): StateFile {
  const content = replayLists(file.content, contentContext(file), group);
  /* v8 ignore next -- the group's lists applied on the old base */
  return content === undefined ? file : { ...file, content };
}

interface Existing {
  readonly draft: Draft;
  readonly names: Names;
  readonly path: string;
  readonly file: StateFile;
  readonly final: StateFile;
}

/**
 * A `new` group meeting an existing file: the same file (apart from derived values) is R3 (dropped), an endpoint route
 * K3, another file K1.
 */
function existingFile(run: Run, at: Existing): false {
  const { draft, names, file, final } = at;
  if (at.path === names.theirs && sameAuthored(file.content, final.content)) {
    run.drafts.splice(run.drafts.indexOf(draft), 1);
    run.note({ case: 'R3', file: names.theirs, path: '', list: 'new' });
    return false;
  }
  const route = routeOf(final);
  const values =
    route === undefined
      ? { kind: 'K1' as const, target: file.content, migration: final.content }
      : {
          kind: 'K3' as const,
          target: { file: at.path, route: formatRoute(route) },
          migration: { file: names.theirs, route: formatRoute(route) },
        };
  draft.key = run.conflict({ ...values, file: names.theirs, path: '' });
  return false;
}

/** The target's file a `new` group would create: at its path, or an endpoint with its route. */
function existingOf(run: Run, path: string, final: StateFile): readonly [string, StateFile] | undefined {
  const there = run.theirs.get(path);
  if (there !== undefined) return [path, there];
  const route = routeOf(final);
  return route === undefined ? undefined : endpointAt(run, route);
}

/** R5: the copy is made from a source the target changed since the base. */
function recopied(run: Run, at: { source: string; original: string; file: string }): void {
  const before = run.input.base.state.get(at.original)?.content;
  if (same(before, run.input.target.state.get(at.source)?.content)) return;
  const tag = causedBy(run.input.events, { file: at.source, path: '' });
  run.note({ case: 'R5', file: at.file, path: '', list: 'new', ...optional('targetMigration', tag) });
}

/**
 * A `new` group: made on the target unless the file (or, for an endpoint, the route) exists there: the same content is
 * R3 (the group is dropped), another endpoint is K3, another file K1; a copy whose source the target removed is K2. A
 * copy whose source the target changed is made from the current source (R5). Returns whether the items replay.
 */
function replayNew(run: Run, group: ChangeGroup, at: { draft: Draft; names: Names }): boolean {
  const { names, draft } = at;
  const mine = created(run.ours, headOf(group), run.input.layout);
  /* v8 ignore next -- the migration applies on its old base, so the group made its file there */
  if (mine === undefined) return false;
  run.ours.set(names.ours, mine);
  const final = finalOf(mine, group);
  const existing = existingOf(run, names.theirs, final);
  if (existing !== undefined) return existingFile(run, { draft, names, path: existing[0], file: existing[1], final });
  return createTheirs(run, group, at);
}

/** Makes a `new` group's file on the target: K2 when the target removed the copy's source, R5 when it changed it. */
function createTheirs(run: Run, group: ChangeGroup, at: { draft: Draft; names: Names }): boolean {
  const { names, draft } = at;
  const copy = group.from === undefined ? undefined : { original: group.from, source: run.follow(group.from) };
  if (copy !== undefined && !run.theirs.has(copy.source)) {
    const base = run.input.base.state.get(copy.original)?.content;
    draft.key = run.conflict({ kind: 'K2', file: names.theirs, path: '', ...optional('base', base) });
    return false;
  }
  const theirs = created(run.theirs, draft.head, run.input.layout);
  /* v8 ignore next -- the target has the source and not the file, so the file can be made */
  if (theirs === undefined) return false;
  run.theirs.set(names.theirs, theirs);
  if (copy !== undefined) recopied(run, { ...copy, file: names.theirs });
  return true;
}

function replayDelete(run: Run, draft: Draft, names: Names): void {
  const ours = run.ours.get(names.ours);
  const theirs = run.theirs.get(names.theirs);
  run.ours.delete(names.ours);
  if (theirs === undefined) {
    run.note({ case: 'R3', file: names.theirs, path: '', list: 'delete' });
    return;
  }
  run.drafts.push(draft);
  if (same(theirs.content, ours?.content)) {
    run.theirs.delete(names.theirs);
    return;
  }
  const base = optional('base', ours?.content);
  draft.key = run.conflict({ kind: 'K2', file: names.theirs, path: '', ...base, target: theirs.content });
}

function replayGroup(run: Run, group: ChangeGroup): void {
  const names = { ours: group.file, theirs: run.follow(group.file) };
  const at = { from: names.ours, to: names.theirs };
  const from = group.from === undefined ? {} : { from: run.follow(group.from) };
  const content = group.content === undefined ? {} : { content: rebaseRefs(group.content, at, run.follow) };
  const draft: Draft = { head: { ...headOf(group), file: names.theirs, ...from, ...content }, lists: emptyLists() };
  if (group.delete === true) return replayDelete(run, draft, names);
  run.drafts.push(draft);
  if (group.new === true && !replayNew(run, group, { draft, names })) return keepWhole(run, group, { draft, names });
  replayGroupLists(run, group, { draft, names });
}

/** Replays a migration on the target. The result keeps the migration's base; conflicts are its `conflict:` blocks. */
export function replayMigration(input: ReplayInput): Replayed {
  const run = new Run(input);
  for (const group of input.migration.changes) replayGroup(run, group);
  const { changes, conflict } = buildChanges(run.drafts, run.seeds);
  const { conflict: _previous, ...rest } = input.migration;
  const migration: Migration = { ...rest, changes, ...(conflict.length === 0 ? {} : { conflict }) };
  return { migration, conflicts: conflict, notes: run.notes };
}
