/**
 * Sync scenario harness for E-24/E-25: a temporary git repository with a tree split from an upstream contract, a sync
 * record, and a base store stub. Helpers edit the tree, write a new upstream input, run sync and inspect results.
 */
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { startStoreStub, type StoreStub, type StubOptions } from '../../test/harness/storeStub.ts';
import { createBaseStore, type BaseStore } from '../../src/split/store.ts';
import { splitPlanner } from '../../src/split/split.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { serializeSyncRecord, type SyncRecord } from '../../src/split/syncRecord.ts';
import { runSync, plainSplitRecord, type RunSyncOptions, type SyncResult } from '../../src/split/sync/index.ts';
import { yamlOf, type Doc } from './fixture.ts';

export const INPUT = 'contracts/orders.yaml';
export const RECORD = 'api/upstream/default.sync.json';

export interface Repo {
  sb: GitSandbox;
  stub: StoreStub;
  store: BaseStore;
  read(p: string): string;
  exists(p: string): boolean;
  write(files: Record<string, string | null>): void;
  /** edit a tree file's text */
  edit(p: string, fn: (t: string) => string): void;
  setInput(d: Doc | string): void;
  commit(msg?: string): string;
  sync(o?: Partial<RunSyncOptions>): Promise<SyncResult>;
  record(): SyncRecord;
  env<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface RepoOptions {
  manifestSplit?: Record<string, unknown>;
  /** mutate the tree files before the initial commit (e.g. to simulate an old split profile) */
  tree?: (files: Record<string, string>) => void;
  /** stop after plain split (no first sync) */
  plainOnly?: boolean;
  /** the record written by plain split: from this input text instead of the split input */
  recordInput?: string;
  stub?: StubOptions;
  recordPatch?: (r: SyncRecord) => SyncRecord;
}

const stubs: StoreStub[] = [];
export async function closeStubs(): Promise<void> { for (const s of stubs.splice(0)) await s.close(); }

export async function makeRepo(doc: Doc, o: RepoOptions = {}): Promise<Repo> {
  const stub = await startStoreStub({ mode: 'immutable', ...o.stub });
  stubs.push(stub);
  const store = createBaseStore({ url: stub.url, name: 'orders-api', source: 'default', env: {}, timeoutMs: 2000, backoffMs: 5, retries: 1 });
  const manifest = { format: 1, name: 'orders-api', dialect: '3.1', layout: { root: 'api' }, split: { source: 'default', baseStore: { url: stub.url, tokenEnv: 'POC_BASE_TOKEN' }, ...(o.manifestSplit ?? {}) } };
  const inputText = yamlOf(doc);
  const r = await splitPlanner({ store: new MemoryStore({ [INPUT]: inputText }), entry: INPUT }, { root: 'api', asOf: '2000-01-01', dropUnused: true, manifest: manifest as never });
  if (r.stopped) throw new Error(`fixture split stopped: ${r.stopped.rule} ${r.stopped.reason}`);
  const files: Record<string, string> = {};
  for (const [p, t] of r.files) if (p !== 'apispectree.yaml') files[p] = t;
  files['apispectree.yaml'] = serializeValue(manifest, 'Opaque');
  o.tree?.(files);
  files[INPUT] = inputText;
  let rec = plainSplitRecord('default', o.recordInput ?? inputText, INPUT);
  if (o.recordPatch) rec = o.recordPatch(rec);
  files[RECORD] = serializeSyncRecord(rec);
  const sb = GitSandbox.create(files);
  const repo: Repo = {
    sb, stub, store,
    read: (p) => readFileSync(sb.path(p), 'utf8'),
    exists: (p) => existsSync(sb.path(p)),
    write: (fs) => sb.write(fs),
    edit: (p, fn) => { const f = sb.path(p); writeFileSync(f, fn(readFileSync(f, 'utf8'))); },
    setInput: (d) => { const f = sb.path(INPUT); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof d === 'string' ? d : yamlOf(d)); },
    commit: (msg = 'change') => sb.commit({ message: msg }),
    env: (fn) => withEnv(sb.env, fn),
    sync: (x = {}) => withEnv(sb.env, () => runSync({ cwd: sb.dir, input: INPUT, store, ...x })),
    record: () => JSON.parse(readFileSync(sb.path(RECORD), 'utf8')) as SyncRecord,
    close: async () => { sb.cleanup(); },
  };
  if (!o.plainOnly) {
    const first = await repo.sync();
    if (first.status !== 'first-sync-recorded') throw new Error(`first sync failed: ${first.status} ${first.message}`);
    repo.commit('first sync');
  }
  return repo;
}

/** Local copy file of a component in an operation (as split names it). */
export const local = (op: string, name: string) => `api/operations/${op}/schemas/${name}.yaml`;
