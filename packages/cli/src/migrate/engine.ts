/**
 * Applying a migration's groups to a tree state (AD §6.2, §6.3; MCD §8.1 step 3): groups in order; within a group
 * `new`, then `rename`, `remove`, `update`, `add` in list order; implicit preconditions (RV-019) and path rules
 * (RV-012) checked on every item. New files come from `content` or from a copy (`from:`, references rewritten for the new
 * location); a root rename moves the file (its history moves with it) and every reference to it; an endpoint whose
 * `x-aspec-endpoint` changed is moved to its placement. The first failure stops the run with the group index, the item,
 * the path and the value found at the base.
 */
import {
  type Route,
  endpointPath,
  endpointRoute,
  formatRoute,
  nameOfFile,
  treeFolderOf,
  type Layout,
} from '../layout/index.ts';
import { getNode, type PathFailureReason } from '../paths/index.ts';
import { createFinding, type ChangeRef, type Finding } from '../report/index.ts';
import { CHANGE_LISTS, VERSIONS_KEY, type ChangeListName } from '../revision/index.ts';
import { isRepoPath } from '../store/index.ts';
import { childPointer, deepEqualOrdered, isJsonObject, objectFromEntries, optional, type Json } from '../util/index.ts';
import { mapRefs, pointRef, refTarget } from './refs.ts';
import { applyChange } from './replay.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { contentContext, newFile, type StateFile, type TreeState } from './state.ts';
import type { ChangeGroup, Migration } from './types.ts';

export interface EngineInput {
  readonly base: TreeState;
  readonly migration: Migration;
  /** Repository path of the migration file (finding locations) */
  readonly file: string;
  readonly layout: Layout;
}

/** The change that wrote a node: the file (path after the migration), the content pointer and the change. */
export interface ChangeOrigin {
  readonly file: string;
  readonly pointer: string;
  readonly change: ChangeRef;
}

export interface EngineResult {
  readonly state: ReadonlyMap<string, StateFile>;
  /** Path after the migration → path at the base, for files that existed at the base */
  readonly origin: ReadonlyMap<string, string>;
  /** Files the migration created (path after the migration) → the copied file for a `from:` copy */
  readonly created: ReadonlyMap<string, string | undefined>;
  /** Indexes of the groups that changed each file (path after the migration) */
  readonly groups: ReadonlyMap<string, readonly number[]>;
  /** Files moved by a root rename or an endpoint move (path after the migration) */
  readonly moved: ReadonlySet<string>;
  readonly origins: readonly ChangeOrigin[];
  /** `update` items whose value equals the node they replace (RV-018) */
  readonly noEffect: readonly ChangeRef[];
  /** RV-019 and RV-012 findings; the state is partial when there is one */
  readonly findings: readonly Finding[];
}

/** Endpoint members a copy never inherits: what apply derives, and `deprecated` (a new endpoint version is current). */
const COPY_DROPS: ReadonlySet<string> = new Set([
  VERSIONS_KEY,
  'x-aspec-superseded-by',
  'x-aspec-supersedes',
  'deprecated',
]);

const FAILURES: Readonly<Record<PathFailureReason, readonly [string, string]>> = {
  missing: ['RV-019', 'missing'],
  exists: ['RV-019', 'exists'],
  'selector-mismatch': ['RV-019', 'selector-mismatch'],
  'enters-ref': ['RV-012', 'enters-ref'],
  positional: ['RV-012', 'positional'],
  ambiguous: ['RV-012', 'ambiguous'],
  'not-container': ['RV-012', 'not-container'],
  'bad-path': ['RV-012', 'unresolved'],
  root: ['RV-012', 'unresolved'],
  'not-renamable': ['RV-012', 'unresolved'],
};

class Run {
  readonly input: EngineInput;
  readonly state: Map<string, StateFile>;
  readonly origin = new Map<string, string>();
  readonly created = new Map<string, string | undefined>();
  readonly groups = new Map<string, number[]>();
  readonly moved = new Set<string>();
  readonly renamed = new Set<string>();
  /** Deleted path → the path at the base of the file it held (a `new` at that path replaces the file) */
  readonly deleted = new Map<string, string>();
  readonly origins: ChangeOrigin[] = [];
  readonly noEffect: ChangeRef[] = [];
  readonly findings: Finding[] = [];

  constructor(input: EngineInput) {
    this.input = input;
    this.state = new Map(input.base);
    for (const path of input.base.keys()) this.origin.set(path, path);
  }

  ref(group: number, list: ChangeRef['list'], index: number): ChangeRef {
    return { migration: this.input.migration.tag, group, list, index };
  }

  touch(path: string, group: number): void {
    this.groups.set(path, [...(this.groups.get(path) ?? []), group]);
  }

  /** The base value at a change path of a file (path after earlier groups), when it resolves. */
  atBase(path: string, changePath: string): Json | undefined {
    const basePath = this.origin.get(path);
    const file = basePath === undefined ? undefined : this.input.base.get(basePath);
    if (file === undefined) return undefined;
    const found = getNode({ root: file.content, context: contentContext(file), path: changePath });
    return found.ok ? found.value : undefined;
  }

  fail(rule: string, at: { template: string; pointer: string; change: ChangeRef; actual: Json }): void {
    this.findings.push(
      createFinding(MIGRATE_REGISTRY.require(rule), {
        template: at.template,
        file: this.input.file,
        pointer: at.pointer,
        change: at.change,
        actual: at.actual,
      }),
    );
  }

  /** Moves a file: its own references re-based, every reference to it re-pointed (AD §6.2 root rename). */
  move(from: string, to: string): void {
    const file = this.state.get(from);
    /* v8 ignore next -- callers check that the file exists */
    if (file === undefined) return;
    const content = mapRefs(file, contentContext(file), (site) => {
      const target = refTarget(from, site.ref);
      return target === undefined ? site.ref : pointRef(to, target === from ? to : target, site.ref);
    });
    this.state.delete(from);
    for (const [path, other] of this.state) {
      const next = mapRefs(other, contentContext(other), (site) =>
        refTarget(path, site.ref) === from ? pointRef(path, to, site.ref) : site.ref,
      );
      if (next !== other.content) this.state.set(path, { ...other, content: next });
    }
    this.state.set(to, { ...file, content });
    this.rekey(from, to);
  }

  rekey(from: string, to: string): void {
    moveKey(this.origin, from, to);
    moveKey(this.created, from, to);
    moveKey(this.groups, from, to);
    if (this.renamed.delete(from)) this.renamed.add(to);
    this.moved.delete(from);
    this.moved.add(to);
    this.origins.splice(
      0,
      this.origins.length,
      ...this.origins.map((item) => (item.file === from ? { ...item, file: to } : item)),
    );
  }
}

function moveKey<T>(map: Map<string, T>, from: string, to: string): void {
  const entry = [...map].find(([key]) => key === from);
  if (entry === undefined) return;
  map.delete(from);
  map.set(to, entry[1]);
}

function itemPointer(group: number, list: string, index: number): string {
  return childPointer(childPointer(childPointer('/changes', group), list), index);
}

function fileFailure(run: Run, at: { group: number; key: string; template: string; actual: Json }): false {
  run.fail('RV-019', {
    template: at.template,
    pointer: childPointer(childPointer('/changes', at.group), at.key),
    change: run.ref(at.group, at.key === 'delete' ? 'delete' : 'new', 0),
    actual: at.actual,
  });
  return false;
}

function stripCopy(file: StateFile): Json {
  if (file.kind !== 'endpoint' || !isJsonObject(file.content)) return file.content;
  return objectFromEntries(Object.entries(file.content).filter(([key]) => !COPY_DROPS.has(key)));
}

/** The content of a `from:` copy: the source's content with references re-based to the new location. */
function copyContent(run: Run, source: string, target: string): Json | undefined {
  const file = run.state.get(source);
  if (file === undefined) return undefined;
  const stripped = { ...file, content: stripCopy(file) };
  return mapRefs(stripped, contentContext(stripped), (site) => {
    const found = refTarget(source, site.ref);
    return found === undefined ? site.ref : pointRef(target, found === source ? target : found, site.ref);
  });
}

function createFile(run: Run, group: ChangeGroup, index: number): boolean {
  if (run.state.has(group.file))
    return fileFailure(run, { group: index, key: 'new', template: 'file-exists', actual: group.file });
  /* v8 ignore next -- a parsed new group has content or from */
  const content = group.from === undefined ? (group.content ?? null) : copyContent(run, group.from, group.file);
  if (content === undefined)
    /* v8 ignore next -- content is undefined only for a copy, whose from is set */
    return fileFailure(run, { group: index, key: 'from', template: 'file-missing', actual: group.from ?? null });
  const file = newFile(group.file, content, run.input.layout);
  if (file === undefined) {
    run.fail('RV-012', {
      template: 'unresolved',
      pointer: childPointer(childPointer('/changes', index), 'file'),
      change: run.ref(index, 'new', 0),
      actual: group.file,
    });
    return false;
  }
  run.state.set(group.file, file);
  // a file deleted earlier in the run and created again replaces it: it keeps the base file's version and history
  // (AD §7.3: the version is the next after the base's), it does not start again at v1.0
  const replaced = run.deleted.get(group.file);
  if (replaced === undefined) run.created.set(group.file, group.from);
  else run.origin.set(group.file, replaced);
  run.origins.push({ file: group.file, pointer: '', change: run.ref(index, 'new', 0) });
  return true;
}

function deleteFile(run: Run, group: ChangeGroup, index: number): boolean {
  if (!run.state.has(group.file))
    return fileFailure(run, { group: index, key: 'delete', template: 'file-missing', actual: group.file });
  run.state.delete(group.file);
  const origin = run.origin.get(group.file);
  if (origin !== undefined) run.deleted.set(group.file, origin);
  run.origin.delete(group.file);
  run.created.delete(group.file);
  run.groups.delete(group.file);
  return true;
}

interface ItemAt {
  readonly group: number;
  readonly list: ChangeListName;
  readonly index: number;
  readonly path: string;
}

function itemFailure(run: Run, file: string, at: ItemAt, reason: PathFailureReason): void {
  const [rule, template] = FAILURES[reason];
  const base = run.atBase(file, at.path);
  run.fail(rule, {
    template,
    pointer: itemPointer(at.group, at.list, at.index),
    change: run.ref(at.group, at.list, at.index),
    actual: { file, path: at.path, ...optional('base', base) },
  });
}

/**
 * Whether a root rename may move a file to a path: a tree file path in a tree folder (never the root index, the
 * manifest, a migration or anything else in the repository, which aspec does not own: AD §4.1, MCD §2).
 */
function treeTarget(to: string, layout: Layout): boolean {
  if (!isRepoPath(to)) return false;
  const folder = treeFolderOf(to, layout);
  return folder !== undefined && folder !== 'root';
}

function rootRename(run: Run, file: string, at: ItemAt, to: string): string | undefined {
  const inside = treeTarget(to, run.input.layout);
  if (!inside || run.state.has(to)) {
    run.fail(inside ? 'RV-019' : 'RV-012', {
      template: inside ? 'file-exists' : 'unresolved',
      pointer: childPointer(itemPointer(at.group, at.list, at.index), 'to'),
      change: run.ref(at.group, at.list, at.index),
      actual: { file, to },
    });
    return undefined;
  }
  run.move(file, to);
  run.renamed.add(to);
  return to;
}

type Item = { readonly path: string; readonly value?: Json; readonly to?: string };

function noEffect(file: StateFile, list: ChangeListName, item: Item): boolean {
  if (list !== 'update') return false;
  const before = getNode({ root: file.content, context: contentContext(file), path: item.path });
  /* v8 ignore next -- update items have a value */
  return before.ok && deepEqualOrdered(before.value, item.value ?? null);
}

/** Applies one item to the file at `path`; returns the file's path afterwards (a root rename moves it). */
function applyItem(run: Run, path: string, at: ItemAt, item: Item): string | undefined {
  /* v8 ignore next -- rename items have a target */
  if (at.list === 'rename' && item.path === '') return rootRename(run, path, at, item.to ?? '');
  const file = run.state.get(path);
  /* v8 ignore next -- the group's file is checked before its items */
  if (file === undefined) return undefined;
  const ref = run.ref(at.group, at.list, at.index);
  if (noEffect(file, at.list, item)) run.noEffect.push(ref);
  const applied = applyChange(file.content, contentContext(file), { list: at.list, item });
  if (!applied.ok) {
    itemFailure(run, path, at, applied.reason);
    return undefined;
  }
  run.state.set(path, { ...file, content: applied.value });
  run.origins.push({ file: path, pointer: applied.pointer, change: ref });
  return path;
}

function applyLists(run: Run, group: ChangeGroup, index: number): boolean {
  let path: string | undefined = group.file;
  for (const list of CHANGE_LISTS)
    for (const [position, item] of (group[list] ?? []).entries()) {
      if (path === undefined) return false;
      path = applyItem(run, path, { group: index, list, index: position, path: item.path }, item);
    }
  if (path === undefined) return false;
  run.touch(path, index);
  return true;
}

function applyGroup(run: Run, group: ChangeGroup, index: number): boolean {
  if (group.delete === true) return deleteFile(run, group, index);
  if (group.new === true && !createFile(run, group, index)) return false;
  if (!run.state.has(group.file))
    return fileFailure(run, { group: index, key: 'file', template: 'file-missing', actual: group.file });
  return applyLists(run, group, index);
}

/** The last group that changed a file, as its location (`/changes/<i>`). */
function lastGroup(run: Run, path: string): number {
  /* v8 ignore next -- a route changes only through a group, so the file has one */
  return (run.groups.get(path) ?? [0]).at(-1) ?? 0;
}

/** The route of an endpoint after the migration when it differs from the route at the base. */
function changedRoute(file: StateFile, base: StateFile): Route | undefined {
  const route = endpointRoute(file.content);
  const before = endpointRoute(base.content);
  if (typeof route !== 'object' || typeof before !== 'object') return undefined;
  return formatRoute(route) === formatRoute(before) ? undefined : route;
}

/** Where an endpoint whose route changed belongs (`undefined` when it stays). */
function placement(run: Run, path: string, file: StateFile): string | undefined {
  const basePath = run.origin.get(path);
  const base = basePath === undefined ? undefined : run.input.base.get(basePath);
  if (file.kind !== 'endpoint' || base === undefined || run.renamed.has(path)) return undefined;
  const route = changedRoute(file, base);
  /* v8 ignore next -- endpoint paths end in a file name */
  const target = route === undefined ? path : endpointPath(route, nameOfFile(path) ?? '', run.input.layout);
  return target === path ? undefined : target;
}

/** Endpoints whose route changed and that no root rename placed: moved to their placement (AD §4.3 rule 2). */
function placeEndpoints(run: Run): void {
  for (const [path, file] of new Map(run.state)) {
    const target = placement(run, path, file);
    if (target === undefined) continue;
    if (run.state.has(target)) {
      const group = lastGroup(run, path);
      fileFailure(run, { group, key: 'file', template: 'file-exists', actual: { file: path, to: target } });
      return;
    }
    run.move(path, target);
  }
}

/** Applies the groups of a migration to a base state. */
export function applyGroups(input: EngineInput): EngineResult {
  const run = new Run(input);
  for (const [index, group] of input.migration.changes.entries()) if (!applyGroup(run, group, index)) break;
  if (run.findings.length === 0) placeEndpoints(run);
  return {
    state: run.state,
    origin: run.origin,
    created: run.created,
    groups: run.groups,
    moved: run.moved,
    origins: run.origins,
    noEffect: run.noEffect,
    findings: run.findings,
  };
}
