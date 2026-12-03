/**
 * Capture (AD §9.2, MCD §7): the working tree compared with the expected tree, file by file, turned into change groups
 * on the file and node where the edit was made. Derived values (version keys, history, version fragments,
 * `x-aspec-versions`, supersede links, the root index, the inventory, the header) are not content: edits of them are
 * dropped with MN-003. New files become `new: true` groups, deleted files `delete: true`, files moved with unchanged
 * content a root `rename`; `--rename` names key, file and endpoint renames (MN-004 when it matches nothing). A member
 * inserted mid-map or mid keyed array is an `add` (its position is dropped: apply appends it). A reorder of an
 * index-addressed array, or members moved inside an ordered map or keyed array, is one `update` (MN-006); a removed and
 * an added key with the same value is RV-018 with the suggested `--rename`.
 */
import {
  INVENTORY_FILE,
  endpointRoute,
  formatRoute,
  rootIndexOf,
  stripRootIndex,
  type Layout,
} from '../layout/index.ts';
import { identityPath, renameNode } from '../paths/index.ts';
import { createFinding, type Finding } from '../report/index.ts';
import { VERSIONS_KEY, historyJson, parseVersion } from '../revision/index.ts';
import {
  canonicalJson,
  childPointer,
  formatPointer,
  getProp,
  isJsonObject,
  objectFromEntries,
  parsePointer,
  sortCodePoint,
  type Json,
} from '../util/index.ts';
import { hasHeader, parseYamlBytes } from '../yaml/index.ts';
import { diffContent, type ContentDiff } from './diff.ts';
import { sameBytes, type ExpectedOk } from './expected.ts';
import { mapRefs, pointRef, refSites, refTarget, withoutVersion } from './refs.ts';
import { sameContent } from './replay.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { contentContext, isExpectedPath, newFile, type StateFile } from './state.ts';
import type { ChangeGroup } from './types.ts';

const MARKERS = [VERSIONS_KEY, 'x-aspec-superseded-by', 'x-aspec-supersedes'];
/** Capture drops insertion positions (MCD §7.1, D2): a member inserted mid-map is an `add`, apply appends it. */
const CAPTURED = { positions: 'append' } as const;
const DECODER = new TextDecoder();

/** A working file read for capture: its file shape (kind, model) and its content without derived values. */
interface Captured {
  readonly file: StateFile;
  /** Content without derived values (version fragments, endpoint markers, root index) */
  readonly content: Json;
  readonly derived: boolean;
}

export type Comparison =
  | { readonly status: 'same' }
  | { readonly status: 'unparsable'; readonly template?: 'version-keys' }
  | { readonly status: 'derived' }
  | { readonly status: 'changed'; readonly expected: Captured; readonly working: Captured }
  | { readonly status: 'new'; readonly working: Captured }
  | { readonly status: 'deleted'; readonly expected: Captured };

function withoutMarkers(file: Pick<StateFile, 'kind' | 'content'>): Json {
  if (file.kind === 'openapi') return stripRootIndex(file.content);
  if (file.kind !== 'endpoint' || !isJsonObject(file.content)) return file.content;
  return objectFromEntries(Object.entries(file.content).filter(([key]) => !MARKERS.includes(key)));
}

/** A file's content without derived values. */
export function strippedContent(file: StateFile): Json {
  const bare = { ...file, content: withoutMarkers(file) };
  return mapRefs(bare, contentContext(bare), (site) => withoutVersion(site.ref));
}

function markers(file: Pick<StateFile, 'kind' | 'content'>): string {
  if (file.kind === 'openapi') return canonicalJson(rootIndexOf(file.content));
  const content = file.content;
  if (file.kind !== 'endpoint' || !isJsonObject(content)) return '';
  return canonicalJson(MARKERS.map((key) => getProp(content, key) ?? null));
}

/** The version key and content of a model-shaped value (one version key). */
function versionEntry(value: Json): readonly [string, Json] | undefined {
  const entries = isJsonObject(value) ? Object.entries(value).filter(([key]) => parseVersion(key) !== undefined) : [];
  return entries.length === 1 ? entries[0] : undefined;
}

/** The value under the version key of a model-shaped value, else the value. */
function unwrapped(value: Json): Json {
  const entry = versionEntry(value);
  return entry === undefined ? value : entry[1];
}

/** The working value read with the shape of `like` (the expected file, or a new file's own shape). */
function asFile(value: Json, like: StateFile): { file: StateFile; derived: boolean } {
  if (like.model === undefined) return { file: { ...like, content: value }, derived: false };
  const history = isJsonObject(value) ? getProp(value, 'migrations') : undefined;
  const sameHistory = canonicalJson(history ?? null) === canonicalJson(historyJson(like.model.history));
  const derived = versionEntry(value)?.[0] !== like.model.version || !sameHistory;
  return { file: { ...like, content: unwrapped(value) }, derived };
}

/** Whether a reference differs from the expected one at the same place only in its version fragment (cycles-12). */
function fragmentEdited(file: StateFile, like: StateFile): boolean {
  const expected = new Map(refSites(like, contentContext(like)).map((site) => [site.pointer, site.ref]));
  return refSites(file, contentContext(file)).some((site) => {
    const before = expected.get(site.pointer);
    return before !== undefined && before !== site.ref && withoutVersion(before) === withoutVersion(site.ref);
  });
}

function captured(value: Json, like: StateFile, header: { working: boolean; expected: boolean }): Captured {
  const { file, derived } = asFile(value, like);
  const markersDiffer = markers(file) !== markers(like);
  return {
    file,
    content: strippedContent(file),
    derived: derived || markersDiffer || header.working !== header.expected || fragmentEdited(file, like),
  };
}

function expectedCaptured(file: StateFile): Captured {
  return { file, content: strippedContent(file), derived: false };
}

function deletedOf(expectedFile: StateFile | undefined): Comparison {
  return expectedFile === undefined
    ? { status: 'same' }
    : { status: 'deleted', expected: expectedCaptured(expectedFile) };
}

/**
 * A file with several version keys (a model file whose version block was copied): which content the author
 * means is unknown, so nothing is diffed and capture refuses it (MN-005) instead of recording the wrapper as content.
 */
const VERSION_KEYS: Comparison = { status: 'unparsable', template: 'version-keys' };

function versionKeyCount(value: Json): number {
  return isJsonObject(value) ? Object.keys(value).filter((key) => parseVersion(key) !== undefined).length : 0;
}

function newOf(path: string, value: Json, layout: Layout): Comparison {
  const shape = newFile(path, unwrapped(value), layout);
  if (shape === undefined) return { status: 'unparsable' };
  return { status: 'new', working: { file: shape, content: strippedContent(shape), derived: false } };
}

function changedOf(value: Json, expectedFile: StateFile, header: { working: boolean; expected: boolean }): Comparison {
  const work = captured(value, expectedFile, header);
  const expected = expectedCaptured(expectedFile);
  const model = expectedFile.model !== undefined;
  if (!sameContent(work.content, expected.content, { kind: expectedFile.kind, model }))
    return { status: 'changed', expected, working: work };
  return { status: work.derived ? 'derived' : 'same' };
}

function compareParsed(
  path: string,
  working: Uint8Array,
  input: { readonly expected: ExpectedOk; readonly layout: Layout },
): Comparison {
  const expectedBytes = input.expected.files.get(path);
  const expectedFile = input.expected.derived.state.get(path);
  const parsed = parseYamlBytes(working, { file: path });
  if (!parsed.ok || expectedFile?.raw !== undefined) return { status: 'unparsable' };
  if (versionKeyCount(parsed.value) > 1) return VERSION_KEYS;
  if (expectedFile === undefined) return newOf(path, parsed.value, input.layout);
  const expected = expectedBytes !== undefined && hasHeader(DECODER.decode(expectedBytes));
  return changedOf(parsed.value, expectedFile, { working: parsed.hasHeader, expected });
}

/**
 * The inventory is derived: an edit of it is MN-003, but an inventory still as it is at the base (the migration not
 * applied yet, as right after `migration new`) is not an edit.
 */
function inventoryStatus(working: Uint8Array | undefined, expected: ExpectedOk): Comparison {
  const base = expected.base.files.get(INVENTORY_FILE);
  const unapplied = working === undefined ? base === undefined : base !== undefined && sameBytes(working, base);
  return unapplied ? { status: 'same' } : { status: 'derived' };
}

/** Compares one path of the working tree with the expected tree. */
export function compareFile(
  path: string,
  working: Uint8Array | undefined,
  input: { readonly expected: ExpectedOk; readonly layout: Layout },
): Comparison {
  const expectedBytes = input.expected.files.get(path);
  if (working !== undefined && expectedBytes !== undefined && sameBytes(working, expectedBytes))
    return { status: 'same' };
  if (path === INVENTORY_FILE) return inventoryStatus(working, input.expected);
  if (working === undefined) return deletedOf(input.expected.derived.state.get(path));
  return compareParsed(path, working, input);
}

/** A `--rename` value. */
export type RenameSpec =
  | {
      readonly kind: 'key';
      readonly file: string;
      readonly pointer: string;
      readonly to: string;
      readonly text: string;
    }
  | { readonly kind: 'file'; readonly from: string; readonly to: string; readonly text: string }
  | { readonly kind: 'route'; readonly from: string; readonly to: string; readonly text: string };

const ROUTE = /^([A-Za-z]+ \S+)=([A-Za-z]+ \S+)$/;

function keyRenameSpec(text: string, hash: number, equals: number): RenameSpec | undefined {
  const pointer = text.slice(hash + 1, equals);
  if (hash === 0 || pointer === '' || parsePointer(pointer) === undefined) return undefined;
  return { kind: 'key', file: text.slice(0, hash), pointer, to: text.slice(equals + 1), text };
}

/** Parses a `--rename` value (MCD §7.2); `undefined` when it has none of the three forms. */
export function parseRename(text: string): RenameSpec | undefined {
  const route = ROUTE.exec(text);
  /* v8 ignore next -- both groups of the pattern always match */
  if (route !== null) return { kind: 'route', from: route[1] ?? '', to: route[2] ?? '', text };
  const hash = text.indexOf('#');
  const equals = text.lastIndexOf('=');
  if (equals <= 0 || equals === text.length - 1) return undefined;
  return hash < 0
    ? { kind: 'file', from: text.slice(0, equals), to: text.slice(equals + 1), text }
    : keyRenameSpec(text, hash, equals);
}

export interface CaptureInput {
  readonly expected: ExpectedOk;
  readonly working: ReadonlyMap<string, Uint8Array>;
  readonly layout: Layout;
  /** Files or folders to capture; everything when absent */
  readonly paths?: readonly string[];
  readonly renames?: readonly string[];
}

export interface CaptureResult {
  readonly groups: readonly ChangeGroup[];
  /** MN-003, MN-006 and RV-018 warnings; MN-004 and MN-005 errors */
  readonly findings: readonly Finding[];
  /** Paths the capture looked at (the scope) */
  readonly scope: readonly string[];
  /**
   * Files whose captured group replaces every group the migration has for them: a `--rename` of a key the migration
   * already changed is captured from the base (MCD S-03: the earlier remove and add cancel against the named rename)
   */
  readonly replaced: readonly string[];
}

function inScope(path: string, paths: readonly string[] | undefined): boolean {
  if (paths === undefined || paths.length === 0) return true;
  return paths.some((prefix) => {
    const folder = prefix.replace(/\/+$/, '');
    return path === folder || path.startsWith(`${folder}/`);
  });
}

function warn(
  rule: string,
  template: string,
  at: { file?: string; pointer?: string; actual?: Json; command?: string },
): Finding {
  return createFinding(MIGRATE_REGISTRY.require(rule), {
    template,
    ...(at.file === undefined ? {} : { file: at.file }),
    ...(at.pointer === undefined ? {} : { pointer: at.pointer }),
    ...(at.actual === undefined ? {} : { actual: at.actual }),
    ...(at.command === undefined ? {} : { command: at.command }),
  });
}

interface Pending {
  /** Paths of the working tree (a reference that resolves to none of them is broken there) */
  readonly present: ReadonlySet<string>;
  readonly changed: Map<string, { expected: Captured; working: Captured }>;
  readonly added: Map<string, Captured>;
  readonly deleted: Map<string, Captured>;
  readonly findings: Finding[];
}

function unparsableFinding(path: string, template = 'unparsable'): Finding {
  return warn('MN-005', template, { file: path, command: `aspec migration apply --discard ${path}` });
}

function compareAll(input: CaptureInput): Pending & { scope: string[] } {
  const paths = new Set([...input.expected.files.keys(), ...input.working.keys()]);
  const scope = sortCodePoint(
    [...paths].filter((path) => isExpectedPath(path, input.layout) && inScope(path, input.paths)),
  );
  const present = new Set(input.working.keys());
  const pending: Pending = { present, changed: new Map(), added: new Map(), deleted: new Map(), findings: [] };
  for (const path of scope) {
    const result = compareFile(path, input.working.get(path), input);
    if (result.status === 'unparsable') pending.findings.push(unparsableFinding(path, result.template));
    if (result.status === 'derived') pending.findings.push(warn('MN-003', 'derived', { file: path }));
    if (result.status === 'changed') {
      if (result.working.derived) pending.findings.push(warn('MN-003', 'derived', { file: path }));
      pending.changed.set(path, { expected: result.expected, working: result.working });
    }
    if (result.status === 'new') pending.added.set(path, result.working);
    if (result.status === 'deleted') pending.deleted.set(path, result.expected);
  }
  return { ...pending, scope };
}

/** The stripped content of a file as it reads after moving it from `from` to `to` (references re-based). */
function rebasedContent(item: Captured, from: string, to: string): Json {
  const file = { ...item.file, content: item.content };
  return mapRefs(file, contentContext(file), (site) => {
    const target = refTarget(from, site.ref);
    return target === undefined ? site.ref : pointRef(to, target === from ? to : target, site.ref);
  });
}

function diffFinds(path: string, diff: ContentDiff): Finding[] {
  const reorders = [
    ...diff.reorders.map((pointer) => warn('MN-006', 'reorder', { file: path, pointer })),
    ...diff.wholeNodes.map((pointer) => warn('MN-006', 'moved', { file: path, pointer })),
  ];
  const hints = diff.renames.map((hint) =>
    warn('RV-018', 'remove-add', {
      file: path,
      pointer: childPointer(hint.parent, hint.from),
      actual: { from: childPointer(hint.parent, hint.from), to: childPointer(hint.parent, hint.to) },
      command: `aspec migration capture --rename ${path}#${childPointer(hint.parent, hint.from)}=${hint.to}`,
    }),
  );
  return [...reorders, ...hints];
}

interface Built {
  readonly groups: Map<string, ChangeGroup>;
  readonly findings: Finding[];
  readonly replaced: Set<string>;
  /** Root renames (old path → new path) */
  readonly moves: Map<string, string>;
}

/** Applies a key rename to the expected content; the rename item, or `undefined` when it does not match. */
function keyRename(
  spec: Extract<RenameSpec, { kind: 'key' }>,
  pair: { expected: Captured; working: Captured },
): { content: Json; item: { path: string; to: string } } | undefined {
  const found = identityPath(pair.expected.content, contentContext(pair.expected.file), spec.pointer);
  if (!found.ok) return undefined;
  const renamed = renameNode(
    { root: pair.expected.content, context: contentContext(pair.expected.file), path: found.path },
    spec.to,
  );
  if (!renamed.ok) return undefined;
  /* v8 ignore next -- the pointer was resolved above */
  const parent = parsePointer(spec.pointer)?.slice(0, -1) ?? [];
  const context = contentContext(pair.working.file);
  const inWorking = identityPath(pair.working.content, context, formatPointer([...parent, spec.to]));
  const stillThere = identityPath(pair.working.content, context, spec.pointer);
  if (!inWorking.ok || stillThere.ok) return undefined;
  return { content: renamed.value, item: { path: found.path, to: spec.to } };
}

function changedGroup(
  path: string,
  pair: { expected: Captured; working: Captured },
  keys: readonly KeySpec[],
  built: Built,
): string[] {
  let base = pair.expected.content;
  const renames: { path: string; to: string }[] = [];
  const unmatched: string[] = [];
  for (const spec of keys) {
    const result = keyRename(spec, { expected: { ...pair.expected, content: base }, working: pair.working });
    if (result === undefined) unmatched.push(spec.text);
    else {
      base = result.content;
      renames.push(result.item);
    }
  }
  const diff = diffContent(base, pair.working.content, contentContext(pair.working.file), CAPTURED);
  built.findings.push(...diffFinds(path, diff));
  const lists = diff.lists;
  // members that only moved inside a map are no change (D2): nothing to record for the file
  if (renames.length > 0 || Object.keys(lists).length > 0)
    built.groups.set(path, { file: path, ...(renames.length > 0 ? { rename: renames } : {}), ...lists });
  return unmatched;
}

function moveGroup(move: Move, pair: { expected: Captured; working: Captured }, built: Built): void {
  const { from, to } = move;
  const diff = diffContent(
    rebasedContent(pair.expected, from, to),
    followMove(pair.working, move),
    contentContext(pair.working.file),
    CAPTURED,
  );
  built.findings.push(...diffFinds(to, diff));
  const { rename, ...lists } = diff.lists;
  built.groups.set(from, { file: from, rename: [{ path: '', to }, ...(rename ?? [])], ...lists });
  built.moves.set(from, to);
}

function routeOf(item: Captured): string | undefined {
  const route = endpointRoute(item.file.content);
  return typeof route === 'object' ? formatRoute(route) : undefined;
}

/** Pairs a deleted and an added file for an explicit file or route rename; `false` when they do not exist. */
function forcedMove(spec: RenameSpec, pending: Pending, built: Built): boolean {
  if (spec.kind === 'key') return true;
  const find = (map: ReadonlyMap<string, Captured>, key: string) =>
    spec.kind === 'file' ? (map.has(key) ? key : undefined) : [...map].find(([, item]) => routeOf(item) === key)?.[0];
  const from = find(pending.deleted, spec.from);
  const to = find(pending.added, spec.to);
  if (from === undefined || to === undefined) return spec.kind === 'route' && sameFileRoute(spec, pending);
  const expected = pending.deleted.get(from);
  const working = pending.added.get(to);
  /* v8 ignore next -- both were found in these maps */
  if (expected === undefined || working === undefined) return false;
  pending.deleted.delete(from);
  pending.added.delete(to);
  moveGroup({ from, to, present: pending.present }, { expected, working }, built);
  return true;
}

/** A route rename whose file stayed in place: the diff already records `update /x-aspec-endpoint`. */
function sameFileRoute(spec: Extract<RenameSpec, { kind: 'route' }>, pending: Pending): boolean {
  return [...pending.changed.values()].some(
    (pair) => routeOf(pair.expected) === spec.from && routeOf(pair.working) === spec.to,
  );
}

/**
 * A moved file's working content with each reference that resolves only from the old path (a `git mv` without editing
 * the file: the target is missing next to the new path but present next to the old one) re-based to the new path, as
 * apply re-bases it. A reference the author re-based by hand, or one broken at both places, is kept as written.
 */
function followMove(item: Captured, move: Move): Json {
  const file = { ...item.file, content: item.content };
  return mapRefs(file, contentContext(file), (site) => {
    const now = refTarget(move.to, site.ref);
    const before = refTarget(move.from, site.ref);
    const stale = now !== undefined && !move.present.has(now) && before !== undefined && move.present.has(before);
    return stale ? pointRef(move.to, before, site.ref) : site.ref;
  });
}

interface Move {
  readonly from: string;
  readonly to: string;
  readonly present: ReadonlySet<string>;
}

/**
 * Files deleted and added with equal content (references re-based, by hand or not at all: a `git mv` to another folder
 * depth moves the bytes unchanged): root renames.
 */
function contentMoves(pending: Pending, built: Built): void {
  for (const [to, working] of new Map(pending.added)) {
    const match = [...pending.deleted].find(([from, expected]) =>
      sameContent(rebasedContent(expected, from, to), followMove(working, { from, to, present: pending.present }), {
        kind: working.file.kind,
        model: working.file.model !== undefined,
      }),
    );
    if (match === undefined) continue;
    pending.deleted.delete(match[0]);
    pending.added.delete(to);
    built.groups.set(match[0], { file: match[0], rename: [{ path: '', to }] });
    built.moves.set(match[0], to);
  }
}

/**
 * A referrer's working content with each reference that still names a moved file's old path re-pointed to the new one:
 * the author moved the file without editing its referrers, and apply re-points them from the root rename.
 */
function followMoves(item: Captured, path: string, moves: ReadonlyMap<string, string>): Captured {
  if (moves.size === 0) return item;
  const file = { ...item.file, content: item.content };
  const content = mapRefs(file, contentContext(file), (site) => {
    const target = refTarget(path, site.ref);
    const to = target === undefined ? undefined : moves.get(target);
    return to === undefined ? site.ref : pointRef(path, to, site.ref);
  });
  return content === item.content ? item : { ...item, content };
}

/**
 * The expected content of a referrer with each reference to a moved file re-pointed to its new path: what apply derives
 * from the root rename (MCD §7.1, S-05), so it is not captured again as `update …/$ref`.
 */
function repointed(item: Captured, path: string, moves: ReadonlyMap<string, string>): Captured {
  if (moves.size === 0) return item;
  const file = { ...item.file, content: item.content };
  const content = mapRefs(file, contentContext(file), (site) => {
    const target = refTarget(path, site.ref);
    const to = target === undefined ? undefined : moves.get(target);
    return to === undefined ? site.ref : pointRef(path, to, site.ref);
  });
  return content === item.content ? item : { ...item, content };
}

function sameCaptured(pair: { readonly expected: Captured; readonly working: Captured }): boolean {
  const { file } = pair.working;
  return sameContent(pair.expected.content, pair.working.content, { kind: file.kind, model: file.model !== undefined });
}

/** Captures the working tree against the expected tree. */
export function captureTree(input: CaptureInput): CaptureResult {
  const pending = compareAll(input);
  const built: Built = { groups: new Map(), findings: [...pending.findings], replaced: new Set(), moves: new Map() };
  const specs = renameSpecs(input.renames ?? [], built);
  for (const spec of specs)
    if (!forcedMove(spec, pending, built)) built.findings.push(warn('MN-004', 'unmatched', { actual: spec.text }));
  contentMoves(pending, built);
  const keys = specs.filter((spec): spec is KeySpec => spec.kind === 'key');
  const moves = built.moves;
  for (const [path, changed] of pending.changed) {
    const pair = {
      expected: repointed(changed.expected, path, moves),
      working: followMoves(changed.working, path, moves),
    };
    if (!sameCaptured(pair)) changedWithRenames(input, { path, pair, keys }, built);
  }
  for (const path of new Set(keys.map((spec) => spec.file).filter((file) => !pending.changed.has(file))))
    if (!renamesFromBase(input, { path, keys }, built))
      built.findings.push(
        ...unmatchedFindings(
          path,
          keys.filter((spec) => spec.file === path).map((spec) => spec.text),
        ),
      );
  addedAndDeleted(pending, built);
  const groups = sortCodePoint(built.groups.entries(), ([path]) => path).map(([, group]) => group);
  return { groups, findings: built.findings, scope: pending.scope, replaced: sortCodePoint(built.replaced) };
}

function unmatchedFindings(path: string, texts: readonly string[]): Finding[] {
  return texts.map((text) => warn('MN-004', 'unmatched', { file: path, actual: text }));
}

/** A changed file with its key renames; renames that do not match the expected content are tried from the base. */
function changedWithRenames(
  input: CaptureInput,
  file: { path: string; pair: { expected: Captured; working: Captured }; keys: readonly KeySpec[] },
  built: Built,
): void {
  const own = file.keys.filter((spec) => spec.file === file.path);
  const trial: Built = { groups: new Map(), findings: [], replaced: new Set(), moves: new Map() };
  const unmatched = changedGroup(file.path, file.pair, own, trial);
  if (unmatched.length > 0 && renamesFromBase(input, { path: file.path, keys: own }, built)) return;
  for (const [path, group] of trial.groups) built.groups.set(path, group);
  built.findings.push(...trial.findings, ...unmatchedFindings(file.path, unmatched));
}

/** Key renames captured from the base content of the file (the migration's groups for it are replaced). */
function renamesFromBase(input: CaptureInput, file: { path: string; keys: readonly KeySpec[] }, built: Built): boolean {
  const own = file.keys.filter((spec) => spec.file === file.path);
  const pair = basePair(input, file.path);
  const trial: Built = { groups: new Map(), findings: [], replaced: new Set(), moves: new Map() };
  const unmatched = pair === undefined ? own.map((spec) => spec.text) : changedGroup(file.path, pair, own, trial);
  if (unmatched.length > 0) return false;
  for (const [path, group] of trial.groups) built.groups.set(path, group);
  built.findings.push(...trial.findings);
  built.replaced.add(file.path);
  return true;
}

/** The base content of a file and its working content, when both exist and parse. */
function basePair(input: CaptureInput, path: string): { expected: Captured; working: Captured } | undefined {
  const base = input.expected.base.state.get(path);
  const shape = input.expected.derived.state.get(path);
  const bytes = input.working.get(path);
  const parsed = bytes === undefined ? undefined : parseYamlBytes(bytes, { file: path });
  if (base === undefined || base.raw !== undefined || shape === undefined || parsed?.ok !== true) return undefined;
  return {
    expected: expectedCaptured(base),
    working: captured(parsed.value, shape, { working: true, expected: true }),
  };
}

function addedAndDeleted(pending: Pending, built: Built): void {
  for (const [path, item] of pending.added) built.groups.set(path, { file: path, new: true, content: item.content });
  for (const path of pending.deleted.keys()) built.groups.set(path, { file: path, delete: true });
}

type KeySpec = Extract<RenameSpec, { kind: 'key' }>;

/** The parsed `--rename` values; malformed ones are MN-004. */
function renameSpecs(texts: readonly string[], built: Built): RenameSpec[] {
  return texts.flatMap((text) => {
    const spec = parseRename(text);
    if (spec === undefined) built.findings.push(warn('MN-004', 'malformed', { actual: text }));
    return spec === undefined ? [] : [spec];
  });
}

/** Whether a working file holds an edit capture would record (changed content, new, deleted or unparsable). */
export function isContentEdit(comparison: Comparison): boolean {
  return comparison.status !== 'same' && comparison.status !== 'derived';
}
