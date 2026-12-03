/**
 * `aspec migration apply` (AD §9.3, MCD §8.1) as one transaction: refuse a tag check refuses (RV-004) and a merged
 * migration the branch modified or deleted (RV-005 `merged-modified`), refuse uncaptured edits (RV-016) unless discarded,
 * build the expected tree from the base and the migration, gate it (RV-006, then `check`), and write it through the
 * journal with the applied record under `.aspec/applied.json` (base, migration digest and the hash of every file the
 * apply produced). The next apply and `status` compare the working tree with that record to find uncaptured edits.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Layout, Manifest } from '../layout/index.ts';
import { createFinding, type Finding, type PlannedOperation } from '../report/index.ts';
import { FsStore, GitTreeStore, type FileStore } from '../store/index.ts';
import { runTransaction, type GateHook, type TransactionResult } from '../txn/index.ts';
import {
  canonicalJson,
  getProp,
  isJson,
  isJsonObject,
  isString,
  optional,
  sha256,
  sortCodePoint,
  type Json,
  type Sha256,
} from '../util/index.ts';
import { revParse, type GitContext } from '../vcs/index.ts';
import { compareFile, isContentEdit } from './capture.ts';
import { computeExpected, layoutOf, sameBytes, type ExpectedOk } from './expected.ts';
import { migrationGate, type GateCheck, type GateResult } from './gate.ts';
import { mergedModified, openTagFindings } from './merged.ts';
import type { OpenMigration } from './open.ts';
import { MIGRATE_REGISTRY } from './rules.ts';
import { isExpectedPath } from './state.ts';

export const APPLIED_RECORD = '.aspec/applied.json';

/** Check findings of the result that apply reports without stopping (warnings and information). */
const NOTE_LEVELS: ReadonlySet<string> = new Set(['W', 'I']);

/** What the last apply wrote: the migration, its base and digest, and the hash of every expected file. */
export interface AppliedRecord {
  readonly migration: string;
  readonly base: string;
  readonly digest: Sha256;
  readonly files: ReadonlyMap<string, Sha256>;
  /**
   * The digest of the migration text capture wrote after this apply (its apply refused, or `--no-apply`): the working
   * tree shows that text's edits, so capturing again is safe (MN-012 refuses only a migration edited otherwise)
   */
  readonly captured?: Sha256;
}

export interface ApplyInput {
  readonly root: string;
  readonly git: GitContext;
  readonly manifest: Manifest;
  readonly open: OpenMigration;
  /** `true`: discard every uncaptured edit; a list: only under these paths */
  readonly discard?: true | readonly string[];
  readonly write: boolean;
  readonly check?: GateCheck;
  /**
   * The expected tree of `open.migration` on its base when the caller already computed it (capture: tidy's proof
   * applied the folded migration), so the base is not read and parsed again
   */
  readonly expected?: ExpectedOk;
}

export type ApplyStatus = 'applied' | 'up-to-date' | 'planned' | 'refused';

export interface ApplyOutcome {
  readonly status: ApplyStatus;
  readonly findings: readonly Finding[];
  readonly expected?: ExpectedOk;
  readonly gate?: GateResult;
  /** Paths whose uncaptured edits were dropped */
  readonly discarded: readonly string[];
  readonly plan: readonly PlannedOperation[];
  readonly transaction?: TransactionResult;
}

/** The digest of a migration file's bytes. */
export function migrationDigest(text: string): Sha256 {
  return sha256(text);
}

function recordJson(record: AppliedRecord): string {
  return `${canonicalJson({
    migration: record.migration,
    base: record.base,
    digest: record.digest,
    files: Object.fromEntries(sortCodePoint(record.files.entries(), ([path]) => path)),
    ...optional('captured', record.captured),
  })}\n`;
}

/** The applied record with the digest of a migration text capture wrote (`AppliedRecord.captured`). */
export function capturedRecordText(record: AppliedRecord, text: string): string {
  return recordJson({ ...record, captured: migrationDigest(text) });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function hashesOf(files: Json | undefined): Map<string, Sha256> | undefined {
  if (files === undefined || !isJsonObject(files)) return undefined;
  return new Map(Object.entries(files).flatMap(([path, hash]) => (isString(hash) ? [[path, hash] as const] : [])));
}

function parseRecord(text: string): AppliedRecord | undefined {
  const value = parseJson(text);
  if (!isJson(value) || !isJsonObject(value)) return undefined;
  const [migration, base, digest, captured] = ['migration', 'base', 'digest', 'captured'].map((key) =>
    getProp(value, key),
  );
  const files = hashesOf(getProp(value, 'files'));
  if (!isString(migration) || !isString(base) || !isString(digest) || files === undefined) return undefined;
  return { migration, base, digest, files, ...(isString(captured) ? { captured } : {}) };
}

/** The record of the last apply, when there is one. */
export async function readRecord(root: string): Promise<AppliedRecord | undefined> {
  const text = await readFile(join(root, APPLIED_RECORD), 'utf8').catch(() => undefined);
  return text === undefined ? undefined : parseRecord(text);
}

/** Hashes of the expected paths (tree files and the inventory) of a store. */
export async function treeHashes(store: FileStore, layout: Layout): Promise<Map<string, Sha256>> {
  const hashes = new Map<string, Sha256>();
  for (const path of await store.list()) {
    if (!isExpectedPath(path, layout)) continue;
    const bytes = await store.read(path);
    /* v8 ignore next -- a listed file is readable */
    if (bytes !== undefined) hashes.set(path, sha256(bytes));
  }
  return hashes;
}

/** The hashes the working tree should have if nobody edited it: the last apply's, else HEAD's. */
async function previousHashes(input: {
  git: GitContext;
  root: string;
  layout: Layout;
  file: string;
}): Promise<ReadonlyMap<string, Sha256> | undefined> {
  const record = await readRecord(input.root);
  if (record !== undefined && record.migration === input.file) return record.files;
  const head = await revParse(input.git, 'HEAD');
  if (head === undefined) return undefined;
  const store = await GitTreeStore.open(input.git, head);
  try {
    return await treeHashes(store, input.layout);
  } finally {
    await store.close();
  }
}

function differing(a: ReadonlyMap<string, Sha256>, b: ReadonlyMap<string, Sha256>): string[] {
  const paths = new Set([...a.keys(), ...b.keys()]);
  return sortCodePoint([...paths].filter((path) => a.get(path) !== b.get(path)));
}

/** Files that changed since the last apply (or since HEAD when there is no record for this migration). */
export async function editedSinceApply(input: {
  readonly git: GitContext;
  readonly root: string;
  readonly manifest: Manifest;
  readonly file: string;
}): Promise<readonly string[]> {
  const layout = layoutOf(input.manifest);
  const previous = await previousHashes({ ...input, layout });
  return previous === undefined ? [] : differing(previous, await treeHashes(new FsStore(input.root), layout));
}

/**
 * Uncaptured edits: files that changed since the last apply (or since HEAD when there is no record for this migration)
 * and hold content the expected tree does not (what capture would record). A file that only differs in derived values
 * or formatting is not an edit: apply restores it.
 */
export async function uncapturedFiles(input: {
  readonly git: GitContext;
  readonly root: string;
  readonly manifest: Manifest;
  readonly file: string;
  readonly expected: ExpectedOk;
}): Promise<readonly string[]> {
  const layout = layoutOf(input.manifest);
  const working = new FsStore(input.root);
  const edited = await editedSinceApply(input);
  const out: string[] = [];
  for (const path of edited)
    if (isContentEdit(compareFile(path, await working.read(path), { expected: input.expected, layout })))
      out.push(path);
  return out;
}

function underAny(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix.replace(/\/$/, '')}/`));
}

/** RV-016 for a file the working tree changed against what the migration produces. */
export function unrecordedFinding(input: { file: string; template: string }): Finding {
  return createFinding(MIGRATE_REGISTRY.require('RV-016'), {
    template: input.template,
    file: input.file,
    pointer: '',
    command: 'aspec migration capture',
  });
}

async function stage(
  input: { readonly expected: ExpectedOk; readonly layout: Layout },
  working: FileStore,
  overlay: { write(path: string, bytes: Uint8Array): Promise<void>; remove(path: string): Promise<void> },
): Promise<void> {
  for (const [path, bytes] of input.expected.files) {
    const current = await working.read(path);
    if (current === undefined || !sameBytes(current, bytes)) await overlay.write(path, bytes);
  }
  for (const path of await working.list())
    if (isExpectedPath(path, input.layout) && !input.expected.files.has(path)) await overlay.remove(path);
}

/** The txn gate of mode `migration`: the staged tree is the expected tree. */
export function stagedGate(expected: ExpectedOk, layout: Layout): GateHook {
  return async ({ after }) => {
    const wrong: Finding[] = [];
    for (const path of await after.list())
      if (isExpectedPath(path, layout) && !expected.files.has(path))
        wrong.push(unrecordedFinding({ file: path, template: 'added' }));
    for (const [path, bytes] of expected.files) {
      const staged = await after.read(path);
      if (staged === undefined || !sameBytes(staged, bytes))
        wrong.push(unrecordedFinding({ file: path, template: 'changed' }));
    }
    return wrong.length === 0 ? { ok: true } : { ok: false, findings: wrong };
  };
}

function planOf(result: TransactionResult): PlannedOperation[] {
  return result.plan.map((item, index) => ({
    id: `apply-${index + 1}`,
    path: item.path,
    action: item.action,
    ...(item.before === null ? {} : { before: item.before }),
    ...(item.after === null ? {} : { after: item.after }),
    resolves: [],
  }));
}

function refused(findings: readonly Finding[], extra: Partial<ApplyOutcome> = {}): ApplyOutcome {
  return { status: 'refused', findings, discarded: [], plan: [], ...extra };
}

function uncapturedRefusal(paths: readonly string[], expected: ExpectedOk): Finding[] {
  return paths.map((file) => unrecordedFinding({ file, template: expected.files.has(file) ? 'changed' : 'added' }));
}

const STATUS: Readonly<Record<TransactionResult['status'], ApplyStatus>> = {
  unchanged: 'up-to-date',
  planned: 'planned',
  committed: 'applied',
  refused: 'refused',
};

function recordOf(open: OpenMigration, expected: ExpectedOk): AppliedRecord {
  return {
    migration: open.file,
    /* v8 ignore next -- a base read from git has its commit */
    base: expected.base.commit ?? '',
    digest: migrationDigest(open.text),
    files: new Map([...expected.files].map(([path, bytes]) => [path, sha256(bytes)])),
  };
}

/** The text of the applied record (`APPLIED_RECORD`) for a migration and its expected tree (also written by `prepare`). */
export function appliedRecordText(open: OpenMigration, expected: ExpectedOk): string {
  return recordJson(recordOf(open, expected));
}

async function commit(input: ApplyInput, expected: ExpectedOk): Promise<TransactionResult> {
  const layout = layoutOf(input.manifest);
  const working = new FsStore(input.root);
  return runTransaction({
    root: input.root,
    command: 'migration apply',
    mode: 'migration',
    stage: async (overlay) => {
      await stage({ expected, layout }, working, overlay);
      await overlay.write(APPLIED_RECORD, appliedRecordText(input.open, expected));
    },
    gate: stagedGate(expected, layout),
    write: input.write,
    // a cascade can rewrite thousands of files: per-file atomic writes inside the journal (AD §8.3 step 11, §17.6)
    atomicLargeTrees: true,
  });
}

/** The uncaptured edits that stop apply, and those `--discard` drops. */
async function edits(
  input: ApplyInput,
  expected: ExpectedOk,
): Promise<{ kept: readonly string[]; discarded: readonly string[] }> {
  const { git, root, manifest, open, discard } = input;
  const edited = await uncapturedFiles({ git, root, manifest, file: open.file, expected });
  const discarded = discard === undefined ? [] : edited.filter((path) => discard === true || underAny(path, discard));
  return { kept: edited.filter((path) => !discarded.includes(path)), discarded };
}

/** Runs apply. */
export async function runApply(input: ApplyInput): Promise<ApplyOutcome> {
  const { open } = input;
  const tags = openTagFindings(open, input.manifest.change.tagPattern);
  if (tags.length > 0) return refused(tags);
  const expected =
    input.expected ??
    (await computeExpected({ git: input.git, migration: open.migration, file: open.file, manifest: input.manifest }));
  if (!expected.ok) return refused(expected.findings);
  const merged = await mergedModified(new FsStore(input.root), input.git, expected.base);
  if (merged.length > 0) return refused(merged, { expected });
  const { kept, discarded } = await edits(input, expected);
  if (kept.length > 0) return refused(uncapturedRefusal(kept, expected), { expected });
  const layout = layoutOf(input.manifest);
  const gate = await migrationGate({ expected, layout, tag: open.migration.tag, ...optional('check', input.check) });
  if (gate.blocking.length > 0) return refused(gate.blocking, { expected, gate });
  const transaction = await commit(input, expected);
  const notes = gate.findings.filter((item) => NOTE_LEVELS.has(item.level));
  const plan = planOf(transaction);
  return {
    status: STATUS[transaction.status],
    findings: [...transaction.findings, ...notes],
    expected,
    gate,
    discarded,
    plan,
    transaction,
  };
}
