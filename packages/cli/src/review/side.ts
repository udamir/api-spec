/**
 * One side of a diff: the tree of a store (a commit, the working tree or an expected tree) with its manifest,
 * inventory, migration files and, when the tree bundles, the effective model of the bundle (both sides are
 * bundled with the head's aspec, the bundle's built-in check only: load errors and missing files). The model is built
 * from the assembled document the outputs are normalized from, where a projection is still a `$ref` with siblings: the
 * effective model merges it into the referenced schema, so changes are named at the resolved contract and
 * `allOf` stays for real compositions (the generator output writes every projection as an `allOf`).
 */
import { bundleState } from '../bundle/index.ts';
import { buildModel, type EffectiveModel } from '../compare/index.ts';
import {
  DEFAULT_LAYOUT,
  INVENTORY_FILE,
  MANIFEST_FILE,
  MIGRATIONS_FOLDER,
  effectiveLayout,
  loadTree,
  parseManifest,
  type Layout,
  type Manifest,
  type ParseCache,
  type Tree,
} from '../layout/index.ts';
import { parseInventory, parseMigration, tagOfPath, type Migration } from '../migrate/index.ts';
import { GitTreeStore, type FileStore } from '../store/index.ts';
import { sha256, type Json } from '../util/index.ts';
import { openCatFile, type CatFileReader, type GitContext } from '../vcs/index.ts';
import { parseYamlBytes } from '../yaml/index.ts';
import type { SideInfo } from './types.ts';

export interface Side {
  readonly info: SideInfo;
  readonly manifest?: Manifest;
  /** The parsed manifest as written (for the policy section), when it parses */
  readonly manifestValue?: Json;
  /** `undefined` without `aspec.yaml` */
  readonly tree?: Tree;
  /** The effective model of the bundle; the empty API without a tree; `undefined` when the tree does not bundle */
  readonly model?: EffectiveModel;
  /** Inventory tags in merge order */
  readonly inventory: readonly string[];
  /** Parsed migration files by tag */
  readonly migrations: ReadonlyMap<string, Migration>;
  /** The files outside the tree folders the diff reads: the manifest, the inventory and the migration files */
  readonly extra: ReadonlyMap<string, Uint8Array>;
}

export interface SideLabel {
  readonly rev: string;
  readonly commit?: string;
}

const EMPTY_API = { openapi: '3.1.0', info: { title: '', version: '' }, paths: {} };

/** The side of a revision without a tree (before `init`). */
export function emptySide(label: SideLabel): Side {
  return {
    info: { ...label, state: 'no-tree' },
    model: buildModel(EMPTY_API),
    inventory: [],
    migrations: new Map(),
    extra: new Map(),
  };
}

function layoutOf(manifest: Manifest | undefined): Layout {
  if (manifest === undefined) return DEFAULT_LAYOUT;
  const layout = effectiveLayout(manifest);
  return { apiFolder: layout.apiFolder.value, stripApiPathPrefix: layout.stripApiPathPrefix.value };
}

async function extraFiles(store: FileStore): Promise<Map<string, Uint8Array>> {
  const paths = [MANIFEST_FILE, INVENTORY_FILE, ...(await store.list(MIGRATIONS_FOLDER))];
  const out = new Map<string, Uint8Array>();
  for (const path of paths.filter((item) => item.endsWith('.yaml'))) {
    const bytes = await store.read(path);
    if (bytes !== undefined) out.set(path, bytes);
  }
  return out;
}

/**
 * Parse results shared by the sides of one operation that loads many revisions (a changelog loads every merged
 * commit): tree files and migration files by path and content, so a file is parsed once, not once per revision.
 */
export interface SideCaches {
  readonly trees: ParseCache;
  readonly migrations: Map<string, Migration | undefined>;
  /** File bytes by git blob id: a blob unchanged between revisions is read from git once */
  readonly blobs: Map<string, Uint8Array>;
  /** One `cat-file` process for the blobs of every revision (close it with `closeSideCaches`) */
  readonly reader: BlobReader;
}

/** A `cat-file --batch` reader started on the first read. */
class BlobReader {
  #reader: CatFileReader | undefined;

  read(git: GitContext, blob: string): Promise<Uint8Array | undefined> {
    this.#reader ??= openCatFile(git);
    return this.#reader.read(blob);
  }

  async close(): Promise<void> {
    const reader = this.#reader;
    this.#reader = undefined;
    await reader?.close();
  }
}

export function sideCaches(): SideCaches {
  return { trees: new Map(), migrations: new Map(), blobs: new Map(), reader: new BlobReader() };
}

/** Ends the shared `cat-file` process of the caches, if one was started. */
export async function closeSideCaches(caches: SideCaches): Promise<void> {
  await caches.reader.close();
}

/**
 * A commit's store whose blobs are read through the shared cache (the same bytes object for the same blob) and the
 * shared reader (a store would start its own `cat-file` process for every revision).
 */
function cachedBlobs(git: GitContext, store: GitTreeStore, caches: SideCaches): FileStore {
  return {
    kind: store.kind,
    list: (prefix) => store.list(prefix),
    read: async (path) => {
      const id = store.blobId(path);
      if (id === undefined) return undefined;
      const known = caches.blobs.get(id);
      if (known !== undefined) return known;
      const bytes = await caches.reader.read(git, id);
      /* v8 ignore next -- the blob of a path the commit's tree lists exists */
      if (bytes !== undefined) caches.blobs.set(id, bytes);
      return bytes;
    },
  };
}

/** Digests by bytes object (the blob cache hands out the same bytes for the same blob; bytes are never mutated). */
const DIGESTS = new WeakMap<Uint8Array, string>();

function parsedMigration(path: string, bytes: Uint8Array, caches: SideCaches): Migration | undefined {
  const digest = DIGESTS.get(bytes) ?? sha256(bytes);
  DIGESTS.set(bytes, digest);
  const key = `${path}\n${digest}`;
  if (caches.migrations.has(key)) return caches.migrations.get(key);
  const migration = parseMigration(bytes, { file: path }).migration;
  caches.migrations.set(key, migration);
  return migration;
}

function migrationsOf(extra: ReadonlyMap<string, Uint8Array>, caches: SideCaches): Map<string, Migration> {
  const out = new Map<string, Migration>();
  for (const [path, bytes] of extra) {
    const migration = tagOfPath(path) === undefined ? undefined : parsedMigration(path, bytes, caches);
    if (migration !== undefined) out.set(migration.tag, migration);
  }
  return out;
}

async function bundledModel(tree: Tree, manifest: Manifest): Promise<EffectiveModel | undefined> {
  const options = {
    name: manifest.name,
    outputs: ['generator'] as const,
    allof: 'keep' as const,
    format: 'yaml' as const,
    skipCheck: false,
    stampSource: false,
    stripExtensions: manifest.bundle.stripExtensions,
    sharing: manifest.sharing,
  };
  const result = await bundleState({ tree, options });
  return result.blocked || result.assembled === undefined ? undefined : buildModel(result.assembled);
}

function inventoryOf(extra: ReadonlyMap<string, Uint8Array>): readonly string[] {
  const bytes = extra.get(INVENTORY_FILE);
  return bytes === undefined ? [] : parseInventory(bytes).tags;
}

/** Loads a side from a store; without `aspec.yaml` the side has no tree. `caches` are shared by many sides. */
export async function loadSide(store: FileStore, label: SideLabel, caches = sideCaches()): Promise<Side> {
  const bytes = await store.read(MANIFEST_FILE);
  if (bytes === undefined) return emptySide(label);
  const { manifest } = parseManifest(bytes);
  const parsed = parseYamlBytes(bytes, { file: MANIFEST_FILE });
  const tree = await loadTree(store, { layout: layoutOf(manifest), cache: caches.trees });
  const extra = await extraFiles(store);
  const model = manifest === undefined ? undefined : await bundledModel(tree, manifest);
  return {
    info: { ...label, state: model === undefined ? 'unbundled' : 'tree' },
    ...(manifest === undefined ? {} : { manifest }),
    ...(parsed.ok ? { manifestValue: parsed.value } : {}),
    tree,
    ...(model === undefined ? {} : { model }),
    inventory: inventoryOf(extra),
    migrations: migrationsOf(extra, caches),
    extra,
  };
}

/** Loads the side of a git revision (read from git objects, no checkout). */
export async function loadRevision(git: GitContext, rev: string, caches?: SideCaches): Promise<Side> {
  const store = await GitTreeStore.open(git, rev);
  try {
    const read = caches === undefined ? store : cachedBlobs(git, store, caches);
    return await loadSide(read, { rev, commit: store.commit }, caches);
  } finally {
    await store.close();
  }
}
