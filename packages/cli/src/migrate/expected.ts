/**
 * The expected tree (MCD §3 principle 2): the tree at `base` (read from git) with the migration applied, computed in
 * memory, headers included. `capture`, `show`, `status`, `check` and `fix` compare against it; `apply` writes it.
 * Untouched files keep their base bytes; every file the migration or the derivation changed is written in canonical
 * form; the inventory gets the migration's line. The files are cached under `.aspec/expected/` keyed by base commit,
 * migration digest, manifest digest and aspec version.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  INVENTORY_FILE,
  MANIFEST_FILE,
  loadTree,
  parseManifest,
  type Layout,
  type Manifest,
  type ParseCache,
  type Tree,
} from '../layout/index.ts';
import { ASPEC_VERSION, createFinding, type Finding } from '../report/index.ts';
import { isModelShape } from '../revision/index.ts';
import { GitTreeStore, type FileStore } from '../store/index.ts';
import {
  AspecError,
  canonicalJson,
  childPointer,
  deepEqualOrdered,
  getProp,
  isAspecError,
  isJson,
  isJsonObject,
  isString,
  sha256,
  sortCodePoint,
  type Json,
} from '../util/index.ts';
import { revParse, tracksAny, type GitContext } from '../vcs/index.ts';
import { derive, type Derived } from './derive.ts';
import { applyGroups, type EngineResult } from './engine.ts';
import { appendInventory, parseInventory, writeInventory } from './inventory.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { fileBytes, fileValue, newFile, stateOfTree, type StateFile, type TreeState } from './state.ts';
import type { Migration } from './types.ts';
import { migrationJson } from './write.ts';

/** The base a migration applies to: its tree state, the loaded tree and the file bytes. */
export interface BaseTree {
  /** The base commit, when the base was read from git */
  readonly commit?: string;
  readonly tree: Tree;
  readonly state: TreeState;
  /** Tree files and the inventory at the base */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** Tags of the inventory at the base */
  readonly inventory: readonly string[];
  /**
   * Parse results of the base files: a tree loaded from expected files with this cache parses only the files whose
   * bytes differ from the base (the gate and `show` load the result tree; a capture of 20,000 files parsed them twice)
   */
  readonly parses: ParseCache;
}

export interface ExpectedOk {
  readonly ok: true;
  readonly base: BaseTree;
  readonly applied: EngineResult;
  readonly derived: Derived;
  /** Tree files and the inventory after the migration */
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** Paths whose bytes differ from the base (written, created or deleted) */
  readonly changed: readonly string[];
}

export interface ExpectedFailure {
  readonly ok: false;
  readonly base?: BaseTree;
  /** RV-019, RV-012, RV-013 (derived values), RV-020 */
  readonly findings: readonly Finding[];
}

export type Expected = ExpectedOk | ExpectedFailure;

const DECODER = new TextDecoder();

/** The layout of a manifest. */
export function layoutOf(manifest: Manifest): Layout {
  return { apiFolder: manifest.apiFolder, stripApiPathPrefix: manifest.stripApiPathPrefix };
}

/** The base loaded from any store (a commit, the index, a test tree); `cache` shares parse results between loads. */
export async function baseOfStore(
  store: FileStore,
  layout: Layout,
  commit?: string,
  cache?: ParseCache,
): Promise<BaseTree> {
  const parses = cache ?? new Map();
  const tree = await loadTree(store, { layout, cache: parses });
  const files = new Map<string, Uint8Array>();
  for (const [path, file] of tree.files) files.set(path, file.bytes);
  const inventory = await store.read(INVENTORY_FILE);
  if (inventory !== undefined) files.set(INVENTORY_FILE, inventory);
  const tags = inventory === undefined ? [] : parseInventory(inventory).tags;
  const state = stateOfTree(tree);
  return { ...(commit === undefined ? {} : { commit }), tree, state, files, inventory: tags, parses };
}

function baseMissing(commit: string | undefined, cause?: unknown): AspecError {
  return new AspecError(
    'missing',
    { rule: 'MN-009', template: 'base-missing', actual: commit ?? null, command: 'git fetch' },
    { cause },
  );
}

/** MN-011: the base commit precedes `aspec init` (no `aspec.yaml`); applying on it would delete the whole tree. */
function baseWithoutTree(commit: string): AspecError {
  return new AspecError('missing', { rule: 'MN-011', template: 'base-without-tree', actual: commit });
}

/**
 * The layout of a commit: its own manifest's, else the given one. A base is read with the layout it was written in, so
 * an endpoint folder changed on the branch without moving the endpoint files (AD §5: that is a migration of root
 * renames) shows as removed endpoints (RV-006) instead of a base without endpoints.
 */
export async function committedLayout(store: FileStore, layout: Layout): Promise<Layout> {
  const bytes = await store.read(MANIFEST_FILE);
  const manifest = bytes === undefined ? undefined : parseManifest(bytes).manifest;
  return manifest === undefined ? layout : layoutOf(manifest);
}

/**
 * Why a commit cannot be a base, without reading it: MN-009 when it is unset or not available locally, MN-011 when it
 * holds no tree (no `aspec.yaml`: a commit before `aspec init`); `undefined` when it can. The check stages report these
 * as findings; `readBase` throws them.
 */
export async function baseProblem(git: GitContext, commit: string | undefined): Promise<AspecError | undefined> {
  if (commit === undefined || (await revParse(git, commit)) === undefined) return baseMissing(commit);
  const store = await GitTreeStore.open(git, commit);
  try {
    return store.blobId(MANIFEST_FILE) === undefined ? baseWithoutTree(store.commit) : undefined;
  } finally {
    await store.close();
  }
}

/**
 * The base tree read from git at `commit`: MN-009 (exit 3) when the commit is not available, MN-011 (exit 3) when it
 * holds no tree (a commit before `aspec init`).
 */
export async function readBase(git: GitContext, commit: string | undefined, layout: Layout): Promise<BaseTree> {
  if (commit === undefined) throw baseMissing(commit);
  const store = await GitTreeStore.open(git, commit).catch((error: unknown) => {
    /* v8 ignore next -- a missing commit is RT-002; anything else is rethrown as it is */
    if (isAspecError(error) && error.seed.rule === 'RT-002') throw baseMissing(commit, error);
    /* v8 ignore next -- a failure other than a missing commit is rethrown as it is */
    throw error;
  });
  try {
    if (store.blobId(MANIFEST_FILE) === undefined) throw baseWithoutTree(store.commit);
    return await baseOfStore(store, await committedLayout(store, layout), store.commit);
  } finally {
    await store.close();
  }
}

function finding(rule: string, at: { template: string; file: string; pointer: string; actual?: Json }): Finding {
  return createFinding(MIGRATE_REGISTRY.require(rule), {
    template: at.template,
    file: at.file,
    pointer: at.pointer,
    ...(at.actual === undefined ? {} : { actual: at.actual }),
  });
}

/** RV-020 for open conflict blocks. */
export function conflictFindings(migration: Migration, file: string): Finding[] {
  return (migration.conflict ?? []).map((block, index) =>
    finding('RV-020', { template: 'open', file, pointer: childPointer('/conflict', index), actual: block.id }),
  );
}

/** RV-013 for derived values only the tree shows: a new model file's content written in the version-keyed form. */
export function derivedValueFindings(migration: Migration, file: string, layout: Layout): Finding[] {
  return migration.changes.flatMap((group, index) => {
    if (group.new !== true || group.content === undefined) return [];
    const created = newFile(group.file, group.content, layout);
    const modelShaped = created?.model !== undefined && isModelShape(group.content);
    return modelShaped
      ? [finding('RV-013', { template: 'derived-value', file, pointer: `/changes/${index}/content` })]
      : [];
  });
}

function unchanged(base: StateFile | undefined, final: StateFile): boolean {
  if (base === final) return true;
  return base !== undefined && base.raw === undefined && deepEqualOrdered(fileValue(base), fileValue(final));
}

function expectedFiles(base: BaseTree, state: ReadonlyMap<string, StateFile>, tag: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const [path, file] of state) {
    const before = base.state.get(path);
    const bytes = base.files.get(path);
    files.set(path, unchanged(before, file) && bytes !== undefined ? bytes : fileBytes(file));
  }
  const inventory = appendInventory(base.inventory, tag);
  const old = base.files.get(INVENTORY_FILE);
  const same = old !== undefined && inventory.length === base.inventory.length;
  files.set(INVENTORY_FILE, same ? old : new TextEncoder().encode(writeInventory(inventory)));
  return files;
}

function changedPaths(base: BaseTree, files: ReadonlyMap<string, Uint8Array>): string[] {
  const paths = new Set([...base.files.keys(), ...files.keys()]);
  return sortCodePoint(
    [...paths].filter((path) => {
      const before = base.files.get(path);
      const after = files.get(path);
      return before === undefined || after === undefined || !sameBytes(before, after);
    }),
  );
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  // Buffer views over the same memory: a native comparison (a per-byte callback dominated capture of 20,000 files)
  return a.length === b.length && Buffer.from(a.buffer, a.byteOffset, a.length).equals(b);
}

/** Applies a migration to a base in memory and derives every derived value. */
export function applyToBase(input: {
  readonly base: BaseTree;
  readonly migration: Migration;
  readonly file: string;
  readonly layout: Layout;
}): Expected {
  const { base, migration, file, layout } = input;
  const refused = [...conflictFindings(migration, file), ...derivedValueFindings(migration, file, layout)];
  if (refused.length > 0) return { ok: false, base, findings: refused };
  const applied = applyGroups({ base: base.state, migration, file, layout });
  if (applied.findings.length > 0) return { ok: false, base, findings: applied.findings };
  const derived = derive({ base: base.state, applied, tag: migration.tag, groups: migration.changes });
  const files = expectedFiles(base, derived.state, migration.tag);
  return { ok: true, base, applied, derived, files, changed: changedPaths(base, files) };
}

/** The expected tree of a migration on its recorded base (read from git). */
export async function computeExpected(input: {
  readonly git: GitContext;
  readonly migration: Migration;
  readonly file: string;
  readonly manifest: Manifest;
}): Promise<Expected> {
  const layout = layoutOf(input.manifest);
  const base = await readBase(input.git, input.migration.base, layout);
  return applyToBase({ base, migration: input.migration, file: input.file, layout });
}

/** The cache key of an expected tree: base commit, migration, manifest and aspec version. */
export function expectedKey(input: { readonly migration: Migration; readonly manifest: Manifest }): string {
  return sha256(
    canonicalJson([
      input.migration.base ?? null,
      migrationJson(input.migration),
      JSON.stringify(input.manifest),
      ASPEC_VERSION,
    ]),
  );
}

const CACHE_ROOT = '.aspec';
export const EXPECTED_CACHE = '.aspec/expected';

function encodeFiles(files: ReadonlyMap<string, Uint8Array>): string {
  const out: Record<string, string> = {};
  for (const [path, bytes] of files) out[path] = Buffer.from(bytes).toString('base64');
  return JSON.stringify({ files: out });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function decodeFiles(text: string): Map<string, Uint8Array> | undefined {
  const value = parseJson(text);
  const files = isJson(value) && isJsonObject(value) ? getProp(value, 'files') : undefined;
  if (files === undefined || !isJsonObject(files)) return undefined;
  const out = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(files)) if (isString(data)) out.set(path, Buffer.from(data, 'base64'));
  return out;
}

/**
 * The expected files of a migration (tree files and the inventory), from the cache when present. A failure is
 * returned as findings and never cached.
 */
export async function cachedExpected(input: {
  readonly git: GitContext;
  readonly root: string;
  readonly migration: Migration;
  readonly file: string;
  readonly manifest: Manifest;
  /** Computes the expected tree on a cache miss (default: `computeExpected`) */
  readonly compute?: () => Promise<Expected>;
  /** `false` (`--no-cache`): neither read nor write the cache */
  readonly cache?: boolean;
}): Promise<{ readonly ok: true; readonly files: ReadonlyMap<string, Uint8Array> } | ExpectedFailure> {
  const path = await cachePath(input);
  const cached = path === undefined ? undefined : await readFile(path, 'utf8').then(decodeFiles, () => undefined);
  if (cached !== undefined) return { ok: true, files: cached };
  const expected = await (input.compute ?? (() => computeExpected(input)))();
  if (!expected.ok) return expected;
  if (path !== undefined) await writeCache(path, expected.files);
  return { ok: true, files: expected.files };
}

/**
 * Where the expected tree of a migration is cached, or `undefined` when the cache cannot be trusted: with `--no-cache`,
 * when the base does not resolve to a commit (the key names the commit, so a moving ref like `main` never reuses another
 * tree), and when git tracks anything under `.aspec/` (an entry committed with a merge request could forge the tree
 * RV-016 compares with).
 */
async function cachePath(input: {
  readonly git: GitContext;
  readonly root: string;
  readonly migration: Migration;
  readonly manifest: Manifest;
  readonly cache?: boolean;
}): Promise<string | undefined> {
  if (input.cache === false || input.migration.base === undefined) return undefined;
  const commit = await revParse(input.git, input.migration.base);
  if (commit === undefined || (await tracksAny(input.git, CACHE_ROOT))) return undefined;
  const key = expectedKey({ migration: { ...input.migration, base: commit }, manifest: input.manifest });
  return join(input.root, EXPECTED_CACHE, `${key}.json`);
}

/** Writes a cache entry; a failed write is ignored (the cache never changes a result). */
async function writeCache(path: string, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, encodeFiles(files));
    await rename(`${path}.tmp`, path);
  } catch {
    // an unwritable cache folder (a read-only checkout, a file in its place) only costs the next run a computation
  }
}

export function textOf(bytes: Uint8Array | undefined): string | undefined {
  return bytes === undefined ? undefined : DECODER.decode(bytes);
}
