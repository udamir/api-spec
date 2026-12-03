/**
 * Derived values (AD §6.2 "No derived values", §6.5, §7; MCD §8.1 step 4): after the groups, apply derives
 * - supersede links for a new endpoint version copied with `from:` from a deprecated predecessor (RV-010), and drops
 *   links that name an endpoint that no longer exists;
 * - versions (AD §7.1, §7.3): each model file whose content differs from the base takes the next version after the
 *   base's, major when the classifier finds a breaking change in a position the file can be used in;
 * - the cascade (AD §7.2): every reference into a model file names its current version; a file whose reference moved
 *   changed too, so this runs to a fixpoint;
 * - history entries (AD §6.5): the migration's group for the file plus the cascade's `$ref` updates, so that applying
 *   the entry to the previous version gives the current one (RV-003); new files start with `{ tag, file, new: true }`;
 * - `x-aspec-versions`: a new endpoint starts at `v1.0`, a changed one takes the next revision;
 * - the root index of `openapi.yaml`.
 */
import { fileVersionMove, type FileMove, type Position, type VersionMove } from '../compare/index.ts';
import { endpointUse } from '../graph/index.ts';
import {
  ROOT_FILE,
  buildRootIndex,
  endpointRoute,
  formatRoute,
  nameOfFile,
  rootIndexOf,
  sameRootIndex,
  withRootIndex,
  type IndexedEndpoint,
} from '../layout/index.ts';
import { getNode } from '../paths/index.ts';
import {
  BASE_VERSION,
  VERSIONS_KEY,
  appendEndpointVersion,
  endpointVersionsJson,
  formatVersion,
  nextMajor,
  nextRevision,
  parseEndpointVersions,
  parseVersion,
  type ChangeLists,
  type HistoryEntry,
} from '../revision/index.ts';
import {
  deepEqualOrdered,
  getProp,
  isJsonObject,
  isString,
  objectFromEntries,
  optional,
  pushTo,
  type Json,
} from '../util/index.ts';
import { diffContent } from './diff.ts';
import type { EngineResult } from './engine.ts';
import { mapSites, pointRef, refSites, refTarget, withVersion, type RefSite } from './refs.ts';
import { replayLists, sameContent } from './replay.ts';
import { contentContext, type StateFile, type TreeState } from './state.ts';
import type { ChangeGroup } from './types.ts';

export interface DeriveInput {
  readonly base: TreeState;
  readonly applied: EngineResult;
  readonly tag: string;
  readonly groups: readonly ChangeGroup[];
}

/** What apply derived for one file after the migration. */
export interface FileVersion {
  readonly file: string;
  /** The path at the base, when the file existed there */
  readonly origin?: string;
  readonly before?: string;
  readonly after?: string;
  /** `none`, `revision` or `major`, `new` for a created file */
  readonly move: VersionMove | 'new';
  readonly changes: readonly { readonly class: string; readonly pointer: string; readonly keyword: string }[];
}

export interface Derived {
  readonly state: ReadonlyMap<string, StateFile>;
  /** Model files and endpoints with their versions, in path order */
  readonly versions: readonly FileVersion[];
}

const SUPERSEDED_BY = 'x-aspec-superseded-by';
const SUPERSEDES = 'x-aspec-supersedes';

type State = Map<string, StateFile>;

function member(file: StateFile | undefined, key: string): Json | undefined {
  return file !== undefined && isJsonObject(file.content) ? getProp(file.content, key) : undefined;
}

function withMember(file: StateFile, key: string, value: Json | undefined): StateFile {
  /* v8 ignore next -- endpoints are objects (their route marker is a member) */
  if (!isJsonObject(file.content)) return file;
  const entries = Object.entries(file.content);
  // a member that exists keeps its place: an endpoint whose versions did not move must stay equal to its base
  if (value !== undefined && Object.hasOwn(file.content, key))
    return { ...file, content: objectFromEntries(entries.map(([name, item]) => [name, name === key ? value : item])) };
  const kept = entries.filter(([name]) => name !== key);
  return { ...file, content: objectFromEntries(value === undefined ? kept : [...kept, [key, value]]) };
}

function operationId(path: string): string {
  /* v8 ignore next -- endpoint paths end in a file name */
  return nameOfFile(path) ?? path;
}

function isEndpoint(file: StateFile | undefined): file is StateFile {
  return file?.kind === 'endpoint';
}

/** The supersede links of one `from:` copy, when both are endpoints and the predecessor is deprecated. */
function linkCopy(state: State, path: string, from: string): void {
  const source = state.get(from);
  const copy = state.get(path);
  if (!isEndpoint(source) || !isEndpoint(copy) || member(source, 'deprecated') !== true) return;
  state.set(from, withMember(source, SUPERSEDED_BY, operationId(path)));
  state.set(path, withMember(copy, SUPERSEDES, operationId(from)));
}

/** Links that name an endpoint that no longer exists are dropped. */
function dropDangling(state: State): void {
  const ids = new Set([...state].filter(([, file]) => isEndpoint(file)).map(([path]) => operationId(path)));
  for (const [path, file] of state) {
    const dangling = [SUPERSEDED_BY, SUPERSEDES].filter((key) => {
      const link = member(file, key);
      return isEndpoint(file) && isString(link) && !ids.has(link);
    });
    if (dangling.length > 0)
      state.set(
        path,
        dangling.reduce((item, key) => withMember(item, key, undefined), file),
      );
  }
}

const VERSION_SEGMENT = /\/v(\d+)(?=\/|$)/;

/** A route with its first `/v<n>/` segment as a placeholder, and `n` (`undefined` without such a segment). */
function versionedRoute(file: StateFile): { readonly key: string; readonly version: number } | undefined {
  const route = endpointRoute(file.content);
  if (typeof route !== 'object') return undefined;
  const text = formatRoute(route);
  const match = VERSION_SEGMENT.exec(text);
  return match === null ? undefined : { key: text.replace(VERSION_SEGMENT, '/v{n}'), version: Number(match[1]) };
}

/**
 * The deprecated endpoint a new endpoint written with `content` is the next version of (MCD S-04, the capture form):
 * same method and route but the next `/v<n+1>/` segment, not linked to a successor yet.
 */
function predecessorOf(state: State, created: StateFile): string | undefined {
  const next = versionedRoute(created);
  if (next === undefined) return undefined;
  return [...state].find(([, file]) => {
    const open = isEndpoint(file) && member(file, 'deprecated') === true && member(file, SUPERSEDED_BY) === undefined;
    const route = open ? versionedRoute(file) : undefined;
    return route?.key === next.key && route.version + 1 === next.version;
  })?.[0];
}

/**
 * Supersede links of new endpoint versions (RV-010): a `from:` copy of a deprecated endpoint, or an endpoint written
 * with `content` whose route is the next version of a deprecated one; links to endpoints that no longer exist are
 * dropped.
 */
function supersedeLinks(state: State, applied: EngineResult): void {
  for (const [path, from] of applied.created) {
    const created = state.get(path);
    const predecessor = from ?? (isEndpoint(created) ? predecessorOf(state, created) : undefined);
    if (predecessor !== undefined) linkCopy(state, path, predecessor);
  }
  dropDangling(state);
}

/** The file at the base a file after the migration came from. */
function baseOf(input: DeriveInput, path: string): StateFile | undefined {
  const origin = input.applied.origin.get(path);
  return origin === undefined ? undefined : input.base.get(origin);
}

/** Every reference into a model file names the file's version in `versions`. */
function refreshRefs(state: State, versions: ReadonlyMap<string, string>): State {
  const next: State = new Map();
  for (const [path, file] of state) {
    const targets = targetsOf(path, file);
    const content = mapSites(file.content, sitesOf(file), (site) => {
      const target = targets.get(site);
      const version = target === undefined ? undefined : versions.get(target);
      return version === undefined ? site.ref : withVersion(site.ref, version);
    });
    next.set(path, content === file.content ? file : { ...file, content });
  }
  return next;
}

const DIRECT: Readonly<Record<string, Position | undefined>> = {
  request: 'request',
  response: 'response',
  parameter: 'parameter',
  header: 'header',
};

/** A file that references a model file, with its references to it (document order). */
interface Use {
  readonly path: string;
  readonly user: StateFile;
  readonly sites: readonly RefSite[];
}

/** Reference sites by file object: unchanged files keep their object across the cascade's rounds. */
const SITES = new WeakMap<StateFile, readonly RefSite[]>();
/** The users of every referenced file, per state: built once instead of walking every file for every view. */
const USERS = new WeakMap<State, ReadonlyMap<string, readonly Use[]>>();

function sitesOf(file: StateFile): readonly RefSite[] {
  const known = SITES.get(file);
  if (known !== undefined) return known;
  const sites = refSites(file, contentContext(file));
  SITES.set(file, sites);
  return sites;
}

/** The files a file's references name, by site (resolved once per file object and path: every round asks again). */
const TARGETS = new WeakMap<StateFile, { readonly path: string; readonly targets: ReadonlyMap<RefSite, string> }>();

function targetsOf(path: string, file: StateFile): ReadonlyMap<RefSite, string> {
  const known = TARGETS.get(file);
  if (known?.path === path) return known.targets;
  const targets = new Map<RefSite, string>();
  for (const site of sitesOf(file)) {
    const target = refTarget(path, site.ref);
    if (target !== undefined) targets.set(site, target);
  }
  TARGETS.set(file, { path, targets });
  return targets;
}

/** Every file's users in state order, each with its sites in document order. */
function usersOf(state: State): ReadonlyMap<string, readonly Use[]> {
  const known = USERS.get(state);
  if (known !== undefined) return known;
  const users = new Map<string, Use[]>();
  for (const [path, user] of state) {
    const byTarget = new Map<string, RefSite[]>();
    for (const [site, target] of targetsOf(path, user)) pushTo(byTarget, target, site);
    for (const [target, sites] of byTarget) pushTo(users, target, { path, user, sites });
  }
  USERS.set(state, users);
  return users;
}

/** The positions one user file uses `file` in. */
function userPositions(state: State, use: Use & { file: string }, seen: ReadonlySet<string>): Position[] {
  const { file, path, user, sites } = use;
  if (user.model !== undefined) return [...positionsOf(state, path, new Set([...seen, file]))];
  const route = endpointRoute(user.content);
  if (typeof route !== 'object') return [];
  return sites.flatMap((site) => {
    const direct = DIRECT[endpointUse(formatRoute(route), site.holder).direction];
    return direct === undefined ? [] : [direct];
  });
}

/** The positions endpoints use a file in, directly or through other model files. */
function positionsOf(state: State, file: string, seen: ReadonlySet<string> = new Set()): Set<Position> {
  const positions = new Set<Position>();
  for (const use of usersOf(state).get(file) ?? [])
    if (!seen.has(use.path) && use.path !== file)
      for (const item of userPositions(state, { ...use, file }, seen)) positions.add(item);
  return positions;
}

function isView(state: State, path: string, file: StateFile): boolean {
  const ref = member(file, '$ref');
  const target = isString(ref) ? refTarget(path, ref) : undefined;
  return target !== undefined && state.get(target)?.model !== undefined && file.kind === 'schema-model';
}

function classify(state: State, path: string, pair: { before: StateFile; after: StateFile }): FileMove {
  const { before, after } = pair;
  if (after.kind === 'example-model')
    return fileVersionMove({ role: 'example', before: before.content, after: after.content });
  if (!isView(state, path, after))
    return fileVersionMove({ role: 'model', before: before.content, after: after.content });
  const positions = [...positionsOf(state, path)];
  return fileVersionMove({ role: 'view', before: before.content, after: after.content, positions });
}

interface Moves {
  readonly versions: Map<string, string>;
  readonly moves: Map<string, FileMove | 'new'>;
}

function versionAfter(base: string, move: FileMove): string {
  const parsed = parseVersion(base);
  /* v8 ignore next -- model versions were parsed when the tree was loaded */
  if (parsed === undefined) return base;
  return formatVersion(move.move === 'major' ? nextMajor(parsed) : nextRevision(parsed));
}

/**
 * The file with every reference written as it would be at the base: from the file's base path to the base path of its
 * target. A reference only re-based or re-pointed by a file move (AD §7.1: a reference move) then compares equal to
 * the base's, and a pure move is no change of content.
 */
function asAtBase(input: DeriveInput, path: string, file: StateFile): StateFile {
  /* v8 ignore next -- called only for a file with a base, which has an origin */
  const origin = input.applied.origin.get(path) ?? path;
  const content = mapSites(file.content, refSites(file, contentContext(file)), (site) => {
    const target = refTarget(path, site.ref);
    if (target === undefined) return site.ref;
    const baseTarget = input.applied.origin.get(target) ?? target;
    return origin === path && baseTarget === target ? site.ref : pointRef(origin, baseTarget, site.ref);
  });
  return content === file.content ? file : { ...file, content };
}

/** The version and move of one model file: `new`, unchanged (no move) or the classified move. */
function moveOf(
  input: DeriveInput,
  state: State,
  path: string,
  file: StateFile,
): { version: string; move?: FileMove | 'new' } {
  const base = baseOf(input, path);
  if (base?.model === undefined) return { version: BASE_VERSION, move: 'new' };
  const changed = input.applied.origin.get(path) !== path || !deepEqualOrdered(base.content, file.content);
  if (!changed) return { version: base.model.version };
  const move = classify(state, path, { before: base, after: asAtBase(input, path, file) });
  const settled = move.move === 'none' ? { ...move, move: 'revision' as const } : move;
  return { version: versionAfter(base.model.version, settled), move: settled };
}

/** One pass: the version of every model file for the current state. */
function movesOf(input: DeriveInput, state: State): Moves {
  const versions = new Map<string, string>();
  const moves = new Map<string, FileMove | 'new'>();
  for (const [path, file] of state) {
    if (file.model === undefined) continue;
    const { version, move } = moveOf(input, state, path, file);
    versions.set(path, version);
    if (move !== undefined) moves.set(path, move);
  }
  return { versions, moves };
}

function sameVersions(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([path, version]) => b.get(path) === version);
}

/** The cascade to a fixpoint: versions and references settle together. */
function cascade(input: DeriveInput, start: State): { state: State; moves: Moves } {
  let state = start;
  let moves = movesOf(input, state);
  for (let round = 0; round <= start.size; round++) {
    state = refreshRefs(start, moves.versions);
    const next = movesOf(input, state);
    if (sameVersions(next.versions, moves.versions)) return { state, moves: next };
    moves = next;
  }
  /* v8 ignore next -- versions only grow from the base's, so the loop settles within one round per file */
  return { state, moves };
}

/** The value items of a group, with the value as the node ends up (version fragments set) where it resolves. */
function settledLists(group: ChangeGroup, final: StateFile): ChangeLists {
  const context = contentContext(final);
  const settle = (item: { path: string; value: Json; note?: string }) => {
    const found = getNode({ root: final.content, context, path: item.path });
    return { path: item.path, value: found.ok ? found.value : item.value, ...optional('note', item.note) };
  };
  return {
    ...optional(
      'rename',
      group.rename?.filter((item) => item.path !== ''),
    ),
    ...optional('remove', group.remove),
    ...optional('update', group.update?.map(settle)),
    ...optional('add', group.add?.map(settle)),
  };
}

function filled<T>(items: readonly T[] | undefined): readonly T[] | undefined {
  return items === undefined || items.length === 0 ? undefined : items;
}

/** The lists without empty ones. */
export function nonEmpty(lists: ChangeLists): ChangeLists {
  return {
    ...optional('rename', filled(lists.rename)),
    ...optional('remove', filled(lists.remove)),
    ...optional('update', filled(lists.update)),
    ...optional('add', filled(lists.add)),
  };
}

/** The group's lists plus the cascade's reference updates, when that replays exactly. */
function groupEntry(base: StateFile, final: StateFile, group: ChangeGroup): ChangeLists | undefined {
  const context = contentContext(final);
  const lists = settledLists(group, final);
  const replayed = replayLists(base.content, context, lists);
  if (replayed === undefined) return undefined;
  const rest = diffContent(replayed, final.content, context).lists;
  /* v8 ignore next -- after a replay of the group only the cascade's reference strings differ (updates) */
  if (rest.remove !== undefined || rest.add !== undefined) return undefined;
  return nonEmpty({ ...lists, update: [...(lists.update ?? []), ...(rest.update ?? [])] });
}

/** The change lists of a history entry: replay of them on the base content gives the final content. */
function entryLists(input: DeriveInput, path: string, pair: { base: StateFile; final: StateFile }): ChangeLists {
  const { base, final } = pair;
  const group = onlyGroup(input, path);
  const fromGroup = group === undefined ? undefined : groupEntry(base, final, group);
  const replayed = fromGroup === undefined ? undefined : replayLists(base.content, contentContext(final), fromGroup);
  const exact = replayed !== undefined && sameContent(replayed, final.content, { kind: final.kind, model: true });
  if (exact && fromGroup !== undefined) return fromGroup;
  return diffContent(base.content, final.content, contentContext(final)).lists;
}

/** The one group that changed a file, when exactly one did and it does not create the file. */
function onlyGroup(input: DeriveInput, path: string): ChangeGroup | undefined {
  const [index, second] = input.applied.groups.get(path) ?? [];
  return index === undefined || second !== undefined ? undefined : input.groups[index];
}

function historyEntry(input: DeriveInput, path: string, pair: { base: StateFile; final: StateFile }): HistoryEntry {
  const moved = input.applied.origin.get(path) !== path;
  const lists = entryLists(input, path, pair);
  return {
    tag: input.tag,
    file: path,
    ...lists,
    ...(moved ? { rename: [{ path: '', to: path }, ...(lists.rename ?? [])] } : {}),
  };
}

function withHistory(input: DeriveInput, path: string, file: StateFile, moves: Moves): StateFile {
  const model = file.model;
  const move = moves.moves.get(path);
  const version = moves.versions.get(path);
  if (model === undefined || move === undefined || version === undefined) return file;
  if (move === 'new') {
    const from = input.applied.created.get(path);
    const entry: HistoryEntry = { tag: input.tag, file: path, new: true, ...optional('from', from) };
    return { ...file, model: { version: BASE_VERSION, history: [{ version: BASE_VERSION, entry }] } };
  }
  const base = baseOf(input, path);
  /* v8 ignore next -- a moved model file has a base model (checked when its move was computed) */
  if (base?.model === undefined) return file;
  const entry = historyEntry(input, path, { base, final: file });
  return { ...file, model: { version, history: [...base.model.history, { version, entry }] } };
}

/**
 * Whether an endpoint's content differs from the base's, its references compared as written at the base: a file moved
 * with unchanged content takes no version (MCD S-05).
 */
function endpointChanged(base: StateFile, file: StateFile): boolean {
  return !deepEqualOrdered(
    withMember(base, VERSIONS_KEY, undefined).content,
    withMember(file, VERSIONS_KEY, undefined).content,
  );
}

function withEndpointVersions(input: DeriveInput, path: string, file: StateFile): StateFile {
  const base = baseOf(input, path);
  if (!isEndpoint(base))
    return withMember(file, VERSIONS_KEY, endpointVersionsJson(appendEndpointVersion([], input.tag)));
  const versions = parseEndpointVersions(member(base, VERSIONS_KEY)).versions;
  const changed = endpointChanged(base, asAtBase(input, path, file));
  const next = changed ? appendEndpointVersion(versions, input.tag) : versions;
  return withMember(file, VERSIONS_KEY, endpointVersionsJson(next));
}

function withIndex(state: State): void {
  const root = state.get(ROOT_FILE);
  if (root === undefined || !isJsonObject(root.content)) return;
  const endpoints: IndexedEndpoint[] = [];
  for (const [file, item] of state) {
    const route = item.kind === 'endpoint' ? endpointRoute(item.content) : undefined;
    if (typeof route === 'object') endpoints.push({ file, route });
  }
  const index = buildRootIndex(endpoints);
  if (!sameRootIndex(rootIndexOf(root.content), index))
    state.set(ROOT_FILE, { ...root, content: withRootIndex(root.content, index) });
}

function lastVersion(file: StateFile | undefined): string | undefined {
  return parseEndpointVersions(member(file, VERSIONS_KEY)).versions.at(-1)?.version;
}

function rowOf(input: DeriveInput, path: string, versions: { before?: string; after?: string }) {
  return {
    file: path,
    ...optional('origin', input.applied.origin.get(path)),
    ...optional('before', versions.before),
    ...optional('after', versions.after),
  };
}

function endpointRow(input: DeriveInput, path: string, file: StateFile): FileVersion | undefined {
  const base = baseOf(input, path);
  const before = lastVersion(base);
  const after = lastVersion(file);
  if (before === after) return undefined;
  return {
    ...rowOf(input, path, { ...optional('before', before), ...optional('after', after) }),
    move: base === undefined ? 'new' : 'revision',
    changes: [],
  };
}

function modelRow(input: DeriveInput, path: string, file: StateFile, move: FileMove | 'new'): FileVersion {
  const changes =
    move === 'new'
      ? []
      : move.changes.map((item) => ({ class: item.class, pointer: item.pointer, keyword: item.keyword }));
  const versions = {
    ...optional('before', baseOf(input, path)?.model?.version),
    ...optional('after', file.model?.version),
  };
  return { ...rowOf(input, path, versions), move: move === 'new' ? 'new' : move.move, changes };
}

function versionRow(path: string, file: StateFile, input: DeriveInput, moves: Moves): FileVersion | undefined {
  if (file.kind === 'endpoint') return endpointRow(input, path, file);
  const move = moves.moves.get(path);
  return move === undefined ? undefined : modelRow(input, path, file, move);
}

/** Derives every value apply owns from the base and the applied groups. */
export function derive(input: DeriveInput): Derived {
  const start: State = new Map(input.applied.state);
  supersedeLinks(start, input.applied);
  const { state: cascaded, moves } = cascade(input, start);
  const state: State = new Map();
  for (const [path, file] of cascaded) {
    const versioned = file.kind === 'endpoint' ? withEndpointVersions(input, path, file) : file;
    state.set(path, withHistory(input, path, versioned, moves));
  }
  withIndex(state);
  const versions = [...state].flatMap(([path, file]) => {
    const row = versionRow(path, file, input, moves);
    return row === undefined ? [] : [row];
  });
  return { state, versions };
}
