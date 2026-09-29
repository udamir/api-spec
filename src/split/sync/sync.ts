/**
 * `apicli split --sync` (HLD §3.3, DD §6.13.8–§6.13.12; M-60–M-66). Track D3.
 *
 * ```text
 * record = upstream/<source>.sync.json ; base = store.get(record.base) (hash verified)
 * B  = splitPlanner(base) ; O = current tree ; T0 = splitPlanner(input)
 * M  = match(B, O), match(T0, B), match(T0, O) for entities new since the base
 * T  = pin(T0, M, O) ; R = merge(B, O, T) with sync precedence ; gate(B, O, T, R)
 * write R (txn) ; sync state while conflicts remain ; record with postSyncTreeDigest after the last conflict
 * ```
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { codePointCompare, sha256 } from '../../util/canon.ts';
import { git } from '../../vcs/git.ts';
import { FsStore, GitTreeStore, MemoryStore, sourceDigest, type FileStore } from '../../store/store.ts';
import { loadManifest, withDefaults, type Manifest } from '../../layout/manifest.ts';
import { loadTree } from '../../layout/tree.ts';
import { SPLIT_PROFILE } from '../../layout/naming.ts';
import { serializeValue } from '../../yaml/serialize.ts';
import { makeFinding, type Finding } from '../../report/types.ts';
import { APICLI_VERSION } from '../../report/envelope.ts';
import { takeSide } from '../../merge/render.ts';
import { computeGroups } from '../../merge/tree.ts';
import { checkStore } from '../../merge/check.ts';
import { classifyChanges } from '../../compare/classify.ts';
import { compareInputFromTree } from '../../compare/fromTree.ts';
import { runGate } from '../../compare/gates.ts';
import { applyJournaled } from '../../txn/journal.ts';
import type { Conflict, MergeEvent, Take } from '../../merge/types.ts';
import type { GateResult } from '../../compare/types.ts';
import { splitPlanner, materializeBindings } from '../split.ts';
import type { SplitResult } from '../types.ts';
import { serializeSyncRecord, type SyncRecord } from '../syncRecord.ts';
import type { BaseStore } from '../store.ts';
import { resolveRef, rewriteRefs, relLink, Side, type FileMap } from './side.ts';
import { matchCommand, matchSides, type Ambiguity, type SideMatch } from './match.ts';
import { pin, type OperationRename, type PinResult, type PlacementMigration } from './pin.ts';
import { buildTriples, mergeTriples, sameFile, type MergeOutput, type SyncConflict } from './merge.ts';
import { modelOf, syncGate, type SyncGateResult } from './gate.ts';
import { newState, readSyncState, removeSyncState, syncKey, writeSyncState, type SyncSides } from './state.ts';
import { sp003Finding } from './migration.ts';
import { diffPaths } from './values.ts';
import { readSide } from '../../merge/model.ts';
import { rootContextForKind } from '../../oas/context.ts';
import { classify } from '../../layout/tree.ts';

export interface RunSyncOptions {
  cwd: string;
  /** tree root (default: the manifest's `layout.root`) */
  root?: string;
  /** new upstream input (path relative to `cwd`) */
  input: string;
  baseFile?: string;
  match?: [string, string][];
  rebaseline?: boolean;
  dryRun?: boolean;
  verifyRecord?: boolean;
  store?: BaseStore;
  /** reference date for split's exception expiry (default: fixed, sync ignores the planned manifest) */
  asOf?: string;
  /** test hook (TC-E25-15): modify the planned writes before the gate */
  inject?: (writes: Map<string, string | null>) => void;
}

export interface MatchSummary { ops: number; files: number; by: Record<string, number> }

export interface RebaselineReport { moved: { from: string; to: string }[]; edited: string[]; gate: GateResult; recordProfile: number; runningProfile: number }

export interface SyncResult {
  exitCode: number;
  status: 'synced' | 'up-to-date' | 'conflicts' | 'first-sync-recorded' | 'first-sync-conflicts' | 'stopped' | 'rebaselined' | 'dry-run' | 'verified';
  message: string;
  findings: Finding[];
  conflicts: SyncConflict[];
  groups: { id: string; members: string[] }[];
  /** MG-011 records (documentation edits that upstream overrode, and the engine's automatic decisions) */
  events: MergeEvent[];
  files: { created: string[]; updated: string[]; removed: string[]; renamed: { from: string; to: string }[]; unchanged: number };
  matches: Partial<Record<'upstreamToBase' | 'baseToTree' | 'upstreamToTree', MatchSummary>>;
  ambiguities: Ambiguity[];
  migrations: PlacementMigration[];
  operationRenames: OperationRename[];
  gate?: SyncGateResult;
  record?: SyncRecord;
  recordWritten: boolean;
  stateKey?: string;
  newBase?: { path: string; sha256: string; created?: boolean };
  /** planned writes (repository paths; null = delete), also for --dry-run */
  writes: Map<string, string | null>;
  rebaseline?: RebaselineReport;
  verify?: { ok: boolean; expected: string; actual: string; fromCommit: string };
  stopped?: { rule?: string; reason: string };
  timings: Record<string, number>;
  /** full match detail (upstream→base, base→tree, upstream→tree) */
  detail?: { tb: SideMatch; bo: SideMatch; to: SideMatch };
}

// ---------------------------------------------------------------------------------------------------------------------
// helpers

const MANIFEST = 'apispectree.yaml';
const emptyFiles = () => ({ created: [], updated: [], removed: [], renamed: [], unchanged: 0 });

function baseResult(): SyncResult {
  return { exitCode: 0, status: 'synced', message: '', findings: [], conflicts: [], groups: [], events: [], files: emptyFiles(), matches: {}, ambiguities: [], migrations: [], operationRenames: [], recordWritten: false, writes: new Map(), timings: {} };
}

function summarize(m: SideMatch): MatchSummary {
  const by: Record<string, number> = {};
  for (const b of m.by.values()) by[b] = (by[b] ?? 0) + 1;
  return { ops: m.ops.size, files: m.files.size, by: Object.fromEntries(Object.entries(by).sort((a, b) => codePointCompare(a[0], b[0]))) };
}

/** Canonical base bytes: the bundled and upgraded input in canonical form (HLD §3.3). */
export function canonicalBase(r: SplitResult): Uint8Array { return Buffer.from(serializeValue(r.inputDoc, 'OpenAPI'), 'utf8'); }

export const inputDigestOf = (raw: Uint8Array | string) => `sha256:${sha256(raw)}`;

/** The record plain split writes (HLD §3.3: input digest and origin, profile, no base). */
export function plainSplitRecord(source: string, inputRaw: Uint8Array | string, origin?: string): SyncRecord {
  return { schema: 'apispectree-sync-record/1', source, input: { ...(origin ? { origin } : {}), digest: inputDigestOf(inputRaw) }, splitProfile: SPLIT_PROFILE, apicliVersion: APICLI_VERSION };
}

function splitOptsFor(m: Manifest, root: string, asOf?: string) {
  return { root, asOf: asOf ?? '2000-01-01', upgrade: true, dropUnused: true, manifest: { name: m.name, layout: m.layout, split: m.split, lint: m.lint } as Partial<Manifest> };
}

async function readTreeFiles(store: FileStore, root: string): Promise<FileMap> {
  const out: FileMap = new Map();
  for (const p of await store.list(root)) {
    const rel = p.slice(root.length + 1);
    if (rel.startsWith('upstream/')) continue;
    const b = await store.read(p);
    if (b) out.set(p, Buffer.from(b).toString('utf8'));
  }
  const m = await store.read(MANIFEST);
  if (m) out.set(MANIFEST, Buffer.from(m).toString('utf8'));
  return out;
}

async function digestOfFiles(files: FileMap, root: string): Promise<string> {
  return `sha256:${await sourceDigest(new MemoryStore(Object.fromEntries(files)), root, MANIFEST)}`;
}

function withWrites(files: FileMap, writes: Map<string, string | null>): FileMap {
  const out = new Map(files);
  for (const [p, t] of writes) { if (t === null) out.delete(p); else out.set(p, t); }
  return out;
}

function upstreamSummary(changes: ReturnType<typeof classifyChanges>): NonNullable<SyncRecord['lastUpstreamChange']> {
  const s = { breaking: 0, nonBreaking: 0, annotation: 0, unclassified: 0 };
  for (const c of changes) { if (c.class === 'breaking') s.breaking++; else if (c.class === 'non-breaking') s.nonBreaking++; else if (c.class === 'annotation') s.annotation++; else s.unclassified++; }
  return { summary: s, changes: changes.map((c) => ({ identityPath: c.identityPath, ...(c.operation ? { operation: c.operation } : {}), action: c.action, class: c.class })) };
}

// ---------------------------------------------------------------------------------------------------------------------
// core (pure, in memory)

export interface CoreInput {
  root: string;
  manifest: Manifest;
  O: FileMap;
  baseBytes: Uint8Array;
  input: { store: FileStore; entry: string };
  match?: [string, string][];
  asOf?: string;
  inject?: (writes: Map<string, string | null>) => void;
}

export interface CoreResult {
  stopped?: { rule: string; reason: string };
  findings: Finding[];
  ambiguities: Ambiguity[];
  B: SplitResult; T0: SplitResult;
  sides: { B: Side; O: Side; T0: Side };
  bo: SideMatch; tb: SideMatch; to: SideMatch;
  pinned: PinResult;
  merged: MergeOutput;
  groups: { id: string; members: string[] }[];
  gate?: SyncGateResult;
  newBase: Uint8Array;
  result: FileMap;
  lastUpstreamChange?: SyncRecord['lastUpstreamChange'];
  timings: Record<string, number>;
}

export async function syncCore(ci: CoreInput): Promise<CoreResult> {
  const tm: Record<string, number> = {};
  let t = performance.now();
  const lap = (k: string) => { const n = performance.now(); tm[k] = n - t; t = n; };
  const so = splitOptsFor(ci.manifest, ci.root, ci.asOf);
  const T0r = await splitPlanner(ci.input, so);
  const Br = await splitPlanner({ store: new MemoryStore({ 'base/openapi.yaml': ci.baseBytes }), entry: 'base/openapi.yaml' }, so);
  lap('split');
  const findings: Finding[] = [];
  const out = { findings, ambiguities: [] as Ambiguity[], B: Br, T0: T0r, newBase: canonicalBase(T0r), timings: tm } as CoreResult;
  if (T0r.stopped || Br.stopped) {
    const s = (T0r.stopped ?? Br.stopped)!;
    findings.push(...(T0r.stopped ? T0r.findings : Br.findings).filter((f) => f.level === 'E'));
    return { ...out, stopped: { rule: s.rule, reason: `${T0r.stopped ? 'input' : 'base'}: ${s.reason}` } };
  }
  const B = Side.fromSplit('base', ci.root, Br);
  const T0 = Side.fromSplit('incoming', ci.root, T0r);
  const O = new Side('current', ci.root, ci.O);
  const bo = matchSides(B, O, { label: 'base-tree', ...(ci.match ? { forced: ci.match } : {}) });
  const tb = matchSides(T0, B, { label: 'upstream-base', components: true, noSimilarityForGenerated: true, ...(ci.match ? { forced: ci.match } : {}) });
  const oMatched = new Set(bo.files.values());
  const to = matchSides(T0, O, { label: 'upstream-tree', exactOnly: true, onlyX: new Set(T0.paths().filter((p) => !tb.files.has(p))), onlyY: new Set(O.paths().filter((p) => !oMatched.has(p))) });
  lap('match');
  Object.assign(out, { sides: { B, O, T0 }, bo, tb, to });
  const amb = [...bo.ambiguous, ...tb.ambiguous];
  if (amb.length) {
    out.ambiguities = amb;
    for (const a of amb) {
      findings.push(makeFinding({
        rule: 'SP-004', level: 'E', file: a.from, identityPath: `${a.label}/${a.stage}`, template: 'ambiguous-match',
        text: `Sync cannot match ${a.from} (${a.label}, by ${a.stage}) to exactly one candidate: ${a.candidates.map((c) => `${c.path} (${c.score})`).join(', ')}.`,
        actual: a.candidates, fixability: 'manual', action: 'Re-run with --match for the right pair.',
        choices: a.candidates.map((c) => ({ label: `${c.path} (${c.score})`, command: matchCommand(a.from, c.path) })),
      }));
    }
    return { ...out, stopped: { rule: 'SP-004', reason: `${amb.length} ambiguous match(es)` } };
  }
  const pinned = pin({ root: ci.root, B, O, T0, tb, bo, to, names: ci.manifest.split.names, operationIds: ci.manifest.split.operationIds });
  findings.push(...pinned.findings);
  lap('pin');
  // operations removed upstream: O operations matched to a base operation that no upstream operation matches
  const tbOps = new Set(tb.ops.values());
  const removedOps = new Set<string>();
  for (const [bop, oop] of bo.ops) if (!tbOps.has(bop)) removedOps.add(oop);
  const triples = buildTriples(ci.root, B, O, pinned, bo);
  const merged = mergeTriples(ci.root, triples, O, removedOps);
  for (const rc of pinned.renameConflicts) {
    const file = `${ci.root}/operations/${rc.current}/operation.yaml`;
    merged.conflicts.push({ id: sha256(`MG-008\0${file}\0`).slice(0, 12), rule: 'SP-002', mg: 'MG-008', file, identityPath: '', state: 'open', validTakes: ['current', 'incoming'], values: { base: rc.base, current: rc.current, incoming: rc.incoming }, detail: 'operation-renamed-on-both-sides' });
  }
  lap('merge');
  ci.inject?.(merged.writes);
  const result = withWrites(ci.O, merged.writes);
  // conflict groups (identical clashes in the members of one copy group)
  const oTree = await loadTree(new MemoryStore(Object.fromEntries(ci.O)));
  const asConflicts = merged.conflicts.map((c) => ({ kind: 'conflict', rule: c.mg ?? c.rule, file: c.file, identityPath: c.identityPath, id: c.id, values: c.values, validTakes: c.validTakes, classification: { current: 'unclassified', incoming: 'unclassified' }, state: c.state }) as Conflict);
  const groups = computeGroups(asConflicts, oTree).map((g) => ({ id: g.id, members: g.members }));
  for (const g of groups) for (const m of g.members) { const c = merged.conflicts.find((x) => x.id === m); if (c) c.groupId = g.id; }
  // gate
  const man = ci.O.get(MANIFEST);
  const addMan = (m: FileMap) => { const x = new Map(m); if (man !== undefined) x.set(MANIFEST, man); return x; };
  const Rc = new Map<string, string>(), Ri = new Map<string, string>();
  for (const [p, text] of result) {
    const hasMarkers = /^<{7} /m.test(text);
    Rc.set(p, hasMarkers ? takeSide(text, 'current') : text);
    Ri.set(p, hasMarkers ? takeSide(text, 'incoming') : text);
  }
  for (const c of merged.conflicts) {
    if (c.identityPath !== '' || c.mg !== 'MG-002') continue;
    const s = merged.sides.get(c.file);
    if (s?.incoming !== undefined) Ri.set(c.file, s.incoming); else { Ri.delete(c.file); for (const r of c.related ?? []) Ri.delete(r); }
  }
  const Tfiles = new Map<string, string>();
  for (const [p, f] of pinned.files) Tfiles.set(p, f.text);
  const B0 = new Map(Br.files); B0.delete(MANIFEST);
  const T00 = new Map(T0r.files); T00.delete(MANIFEST);
  out.gate = await syncGate({ B: addMan(B0), O: addMan(ci.O), T0: addMan(T00), T: addMan(Tfiles), Rc: addMan(Rc), Ri: addMan(Ri) });
  lap('gate');
  const [mB, mT0] = await Promise.all([modelOf(addMan(B0)), modelOf(addMan(T00))]);
  out.lastUpstreamChange = upstreamSummary(classifyChanges(mB, mT0));
  lap('classify');
  return { ...out, pinned, merged, groups, result };
}

// ---------------------------------------------------------------------------------------------------------------------
// first sync (HLD §3.3 "First sync", DD §6.13.12; M-63)

async function firstSyncConflicts(root: string, manifest: Manifest, O: FileMap, input: { store: FileStore; entry: string }, asOf?: string): Promise<{ conflicts: SyncConflict[]; sides: Record<string, SyncSides['files'][string]>; T0: SplitResult; stopped?: string }> {
  const T0r = await splitPlanner(input, splitOptsFor(manifest, root, asOf));
  if (T0r.stopped) return { conflicts: [], sides: {}, T0: T0r, stopped: T0r.stopped.reason };
  const T0 = Side.fromSplit('incoming', root, T0r);
  const Os = new Side('current', root, O);
  const to = matchSides(T0, Os, { label: 'upstream-tree' });
  const pinned = pin({ root, O: Os, T0, to });
  const triples = buildTriples(root, undefined, Os, pinned, undefined);
  const conflicts: SyncConflict[] = [];
  const sides: Record<string, SyncSides['files'][string]> = {};
  const kindOf = (p: string) => classify(p.slice(root.length + 1), 'templates').kind;
  const add = (file: string, identityPath: string, current: unknown, incoming: unknown) => {
    const id = sha256(`SP-005\0${file}\0${identityPath}`).slice(0, 12);
    conflicts.push({ id, rule: 'SP-005', file, identityPath, state: 'open', validTakes: ['current', 'incoming'], values: { ...(current !== undefined ? { current } : {}), ...(incoming !== undefined ? { incoming } : {}) } });
  };
  for (const t of triples) {
    const kind = kindOf(t.path);
    const ctx = rootContextForKind(kind);
    if (t.current !== undefined && t.incoming !== undefined) {
      if (sameFile(root, t.current, t.incoming)) continue;
      const c = readSide(t.current, ctx).value, i = readSide(t.incoming, ctx).value;
      const d = diffPaths(c, i, ctx);
      if (!d.length) continue;
      sides[t.path] = { kind, current: t.current, incoming: t.incoming, docTakes: [] };
      for (const x of d) add(t.path, x.identityPath, x.current, x.incoming);
    } else if (t.current !== undefined || t.incoming !== undefined) {
      sides[t.path] = { kind, ...(t.current !== undefined ? { current: t.current } : {}), ...(t.incoming !== undefined ? { incoming: t.incoming } : {}), docTakes: [] };
      add(t.path, '', t.current !== undefined ? readSide(t.current, ctx).value : undefined, t.incoming !== undefined ? readSide(t.incoming, ctx).value : undefined);
    }
  }
  conflicts.sort((a, b) => codePointCompare(a.file, b.file) || codePointCompare(a.identityPath, b.identityPath));
  return { conflicts, sides, T0: T0r };
}

// ---------------------------------------------------------------------------------------------------------------------
// rebaseline (P-10, DD §6.13.10; M-64)

async function rebaselineFiles(root: string, O: FileMap, base: SplitResult): Promise<{ files: FileMap; moved: { from: string; to: string }[]; edited: string[] }> {
  const Bn = Side.fromSplit('base', root, base);
  const Os = new Side('current', root, O);
  const bo = matchSides(Bn, Os, { label: 'rebaseline' });
  const oToB = new Map<string, string>();
  for (const [b, o] of bo.files) oToB.set(o, b);
  const move = new Map<string, string>();
  const edited: string[] = [];
  for (const [b, o] of bo.files) {
    if (b === o) continue;
    const of = Os.get(o)!, bf = Bn.get(b)!;
    const norm = rewriteRefs(of.value, o, b, (q) => oToB.get(q) ?? q);
    if (JSON.stringify(norm) === JSON.stringify(bf.value) || sameFile(root, serializeValue(norm, bf.ctx), serializeValue(bf.value, bf.ctx))) move.set(o, b);
    else edited.push(o);
  }
  const target = (p: string) => move.get(p) ?? p;
  const files: FileMap = new Map();
  for (const [p, text] of O) {
    const f = Os.get(p);
    if (!f) { files.set(p, text); continue; }
    const np = target(p);
    const value = rewriteRefs(f.value, p, np, (q) => target(q));
    const links = f.links.map((l) => ({ kind: l.kind, target: relLink(np, target(resolveRef(p, l.target))) }));
    files.set(np, serializeValue(value, f.ctx, { comments: f.comments, links }));
  }
  return { files, moved: [...move].map(([from, to]) => ({ from, to })).sort((a, b) => codePointCompare(a.from, b.from)), edited: edited.sort(codePointCompare) };
}

async function docOf(files: FileMap): Promise<Record<string, unknown>> {
  const tree = await loadTree(new MemoryStore(Object.fromEntries(files)));
  const ci = compareInputFromTree(tree);
  materializeBindings(tree, ci.doc);
  return ci.doc;
}

// ---------------------------------------------------------------------------------------------------------------------
// orchestration

async function gitInfo(cwd: string): Promise<{ top: string; gitDir?: string }> {
  const t = await git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true });
  if (t.code !== 0) return { top: resolve(cwd) };
  const g = await git(cwd, ['rev-parse', '--absolute-git-dir']);
  return { top: t.stdout.trim(), gitDir: g.stdout.trim() };
}

function writeRecordFile(top: string, path: string, rec: SyncRecord): void {
  applyJournaled(top, `sync-record-${sha256(path).slice(0, 8)}`, 'split --sync', 'none', new Map([[path, serializeSyncRecord(rec)]]));
}

export async function runSync(opts: RunSyncOptions): Promise<SyncResult> {
  const res = baseResult();
  const stop = (exitCode: number, reason: string, rule?: string): SyncResult => Object.assign(res, { exitCode, status: 'stopped' as const, message: reason, stopped: { ...(rule ? { rule } : {}), reason } });
  const { top, gitDir } = await gitInfo(opts.cwd);
  const mText = existsSync(join(top, MANIFEST)) ? readFileSync(join(top, MANIFEST), 'utf8') : undefined;
  const manifest = (mText ? loadManifest(mText).manifest : undefined) ?? withDefaults({ name: 'api' });
  const root = (opts.root ?? manifest.layout.root).replace(/\/$/, '');
  const source = manifest.split.source;
  const recordPath = `${root}/upstream/${source}.sync.json`;
  const recAbs = join(top, recordPath);
  const record = existsSync(recAbs) ? (JSON.parse(readFileSync(recAbs, 'utf8')) as SyncRecord) : undefined;
  const inputAbs = resolve(opts.cwd, opts.input);
  if (!existsSync(inputAbs)) return stop(3, `input not found: ${opts.input}`);
  const inputRaw = readFileSync(inputAbs);
  const inputDigest = inputDigestOf(inputRaw);
  const origin = relative(realpathSync(top), realpathSync(inputAbs)).split('\\').join('/');
  const input = { store: new FsStore(top, { refuseSymlinks: true }) as FileStore, entry: origin };
  const store = opts.store ?? (await import('../store.ts')).baseStoreFromManifest(manifest);
  // current tree; a pending sync state restarts from the tree before that sync
  let O = await readTreeFiles(new FsStore(top), root);
  const pending = gitDir ? readSyncState(gitDir) : undefined;
  if (pending) for (const [p, t] of Object.entries(pending.sides.treeBefore)) { if (t === null) O.delete(p); else O.set(p, t); }
  const treeBefore = await digestOfFiles(O, root);
  const t0 = performance.now();

  if (opts.verifyRecord) return verifyRecord(opts, res, { top, root, recordPath, manifest, record, inputDigest, input, store });

  // ---- first sync
  if (!record?.base) {
    if (!store) return stop(2, 'split.baseStore is not configured');
    const firstSame = record?.input.digest === inputDigest;
    const T0r = await splitPlanner(input, splitOptsFor(manifest, root, opts.asOf));
    if (T0r.stopped) return stop(1, `input: ${T0r.stopped.reason}`, T0r.stopped.rule);
    const bytes = canonicalBase(T0r);
    const baseSha = sha256(bytes);
    const newRecord: SyncRecord = { schema: 'apispectree-sync-record/1', source, input: { origin, digest: inputDigest }, base: { path: store.pathFor(baseSha), sha256: baseSha }, splitProfile: SPLIT_PROFILE, apicliVersion: APICLI_VERSION };
    if (firstSame) {
      res.newBase = { path: store.pathFor(baseSha), sha256: baseSha };
      if (opts.dryRun) return Object.assign(res, { status: 'dry-run' as const, message: 'first sync: same input digest; would upload the base and write the record', record: { ...newRecord, postSyncTreeDigest: treeBefore } });
      const put = await store.put(bytes);
      res.newBase.created = put.created;
      const rec = { ...newRecord, postSyncTreeDigest: treeBefore };
      writeRecordFile(top, recordPath, rec);
      return Object.assign(res, { status: 'first-sync-recorded' as const, message: 'first sync: input equals the recorded split input; base uploaded, record written, tree unchanged', record: rec, recordWritten: true });
    }
    const fs1 = await firstSyncConflicts(root, manifest, O, input, opts.asOf);
    if (fs1.stopped) return stop(1, fs1.stopped);
    res.conflicts = fs1.conflicts;
    for (const c of fs1.conflicts) res.findings.push(makeFinding({ rule: 'SP-005', level: 'E', file: c.file, identityPath: c.identityPath, template: 'first-sync-difference', text: `First sync: ${c.file}${c.identityPath ? ` at ${c.identityPath}` : ''} differs between the tree and the input; it may be a tree edit or an upstream change.`, fixability: 'manual', action: 'Keep the tree version (--take current) or apply the upstream version (--take incoming).', choices: [{ label: 'keep tree edit', command: `apicli merge resolve ${c.id} --take current` }, { label: 'apply upstream', command: `apicli merge resolve ${c.id} --take incoming` }] }));
    const key = syncKey(source, baseSha);
    res.stateKey = key;
    res.newBase = { path: store.pathFor(baseSha), sha256: baseSha };
    if (opts.dryRun) return Object.assign(res, { status: 'dry-run' as const, exitCode: fs1.conflicts.length ? 7 : 0, message: `first sync: ${fs1.conflicts.length} difference(s)` });
    res.newBase.created = (await store.put(bytes)).created;
    if (!fs1.conflicts.length) {
      const rec = { ...newRecord, postSyncTreeDigest: treeBefore };
      writeRecordFile(top, recordPath, rec);
      return Object.assign(res, { status: 'first-sync-recorded' as const, message: 'first sync: no differences', record: rec, recordWritten: true });
    }
    if (!gitDir) return stop(2, 'sync conflicts need a git work tree for the sync state');
    const state = newState(key, { base: null, input: inputDigest.slice(7), treeBefore }, fs1.conflicts, [], newRecord);
    writeSyncState(gitDir, state, { key, root, recordPath, files: fs1.sides, treeBefore: {} });
    return Object.assign(res, { exitCode: 7, status: 'first-sync-conflicts' as const, message: `first sync: ${fs1.conflicts.length} SP-005 difference(s) to resolve`, record: newRecord });
  }

  // ---- base
  if (!store) return stop(2, 'split.baseStore is not configured');
  let baseBytes: Uint8Array;
  if (opts.baseFile) {
    const raw = readFileSync(resolve(opts.cwd, opts.baseFile));
    if (inputDigestOf(raw) !== record.input.digest) return stop(3, `--base-file ${opts.baseFile} does not match the recorded input digest ${record.input.digest} (got ${inputDigestOf(raw)})`);
    const br = await splitPlanner({ store: new MemoryStore({ 'recover/openapi.yaml': raw }), entry: 'recover/openapi.yaml' }, splitOptsFor(manifest, root, opts.asOf));
    if (br.stopped) return stop(3, `--base-file: ${br.stopped.reason}`);
    baseBytes = canonicalBase(br);
    if (!opts.dryRun) await store.put(baseBytes);
    if (sha256(baseBytes) !== record.base.sha256) res.findings.push(makeFinding({ rule: 'SP-003', level: 'I', file: recordPath, template: 'base-rederived', identityPath: 'base', text: `The re-derived canonical base has sha256 ${sha256(baseBytes)}, the record names ${record.base.sha256}; the record digest check (raw input) accepted it.` }));
  } else {
    try { baseBytes = await store.get(record.base); } catch (e) {
      const be = e as { exit?: number; message: string };
      return stop(be.exit ?? 3, be.message);
    }
    if (opts.dryRun) {
      try { await (await import('../store.ts')).probeOrThrow(store, record.base); } catch (e) { const be = e as { exit?: number; message: string }; return stop(be.exit ?? 3, be.message); }
    }
  }

  // ---- split profile (P-10)
  if (record.splitProfile !== SPLIT_PROFILE) {
    if (!opts.rebaseline) return stop(2, `the recorded split profile ${record.splitProfile} differs from the running profile ${SPLIT_PROFILE}; run apicli split --sync --rebaseline first`, 'split-profile');
    const Bn = await splitPlanner({ store: new MemoryStore({ 'base/openapi.yaml': baseBytes }), entry: 'base/openapi.yaml' }, splitOptsFor(manifest, root, opts.asOf));
    if (Bn.stopped) return stop(1, `base: ${Bn.stopped.reason}`);
    const rb = await rebaselineFiles(root, O, Bn);
    const gate = runGate({ mode: 'preserve', before: await docOf(O), after: await docOf(rb.files) });
    const writes = new Map<string, string | null>();
    for (const [p, t] of rb.files) if (O.get(p) !== t) writes.set(p, t);
    for (const p of O.keys()) if (!rb.files.has(p)) writes.set(p, null);
    res.writes = writes;
    res.rebaseline = { moved: rb.moved, edited: rb.edited, gate, recordProfile: record.splitProfile, runningProfile: SPLIT_PROFILE };
    for (const e of rb.edited) res.findings.push(makeFinding({ rule: 'SP-003', level: 'I', file: e, template: 'rebaseline-edited', identityPath: 'rebaseline', text: `${e} was edited in the tree; it keeps its current placement and name under the new split profile.` }));
    res.files.renamed = rb.moved;
    if (!gate.ok) return Object.assign(stop(1, 'rebaseline changes the effective API (preserve gate failed)'), { rebaseline: res.rebaseline });
    const rec: SyncRecord = { ...record, splitProfile: SPLIT_PROFILE, apicliVersion: APICLI_VERSION, postSyncTreeDigest: await digestOfFiles(rb.files, root) };
    if (opts.dryRun) return Object.assign(res, { status: 'dry-run' as const, message: 'rebaseline (dry run)', record: rec });
    if (writes.size) applyJournaled(top, `rebaseline-${sha256(treeBefore).slice(0, 12)}`, 'split --sync --rebaseline', 'preserve', writes);
    writeRecordFile(top, recordPath, rec);
    return Object.assign(res, { status: 'rebaselined' as const, message: `rebaselined from split profile ${record.splitProfile} to ${SPLIT_PROFILE}: ${rb.moved.length} file(s) moved, ${rb.edited.length} edited entit(ies) kept; commit this result, then run the normal sync`, record: rec, recordWritten: true });
  }

  // ---- the three-way sync
  const core = await syncCore({ root, manifest, O, baseBytes, input, ...(opts.match ? { match: opts.match } : {}), ...(opts.asOf ? { asOf: opts.asOf } : {}), ...(opts.inject ? { inject: opts.inject } : {}) });
  res.timings = { ...core.timings, total: performance.now() - t0 };
  res.findings.push(...core.findings);
  res.ambiguities = core.ambiguities;
  if (core.tb) res.detail = { tb: core.tb, bo: core.bo, to: core.to };
  if (core.stopped) return stop(core.stopped.rule === 'SP-004' ? 1 : 3, core.stopped.reason, core.stopped.rule);
  res.matches = { upstreamToBase: summarize(core.tb), baseToTree: summarize(core.bo), upstreamToTree: summarize(core.to) };
  res.migrations = core.pinned.migrations;
  res.operationRenames = core.pinned.opRenames;
  res.conflicts = core.merged.conflicts;
  res.groups = core.groups;
  res.events = core.merged.events;
  res.files = { created: core.merged.created, updated: core.merged.updated, removed: core.merged.removed, renamed: core.merged.renamed, unchanged: core.merged.unchanged };
  res.writes = core.merged.writes;
  res.gate = core.gate;
  const newSha = sha256(core.newBase);
  res.newBase = { path: store.pathFor(newSha), sha256: newSha };
  const key = syncKey(source, newSha);
  res.stateKey = key;
  for (const e of core.merged.events) if (e.detail === 'discarded-documentation') res.findings.push(makeFinding({ rule: 'MG-011', level: 'I', file: e.file, identityPath: e.identityPath, template: 'upstream-overrode-documentation', text: `Upstream changed ${e.identityPath || 'the file'} in ${e.file}; the tree's documentation edit was discarded.`, actual: e.values?.current, expected: e.values?.incoming }));
  for (const r of core.pinned.opRenames) res.findings.push(makeFinding({ rule: 'SP-003', level: 'W', file: `${root}/operations/${r.to}/operation.yaml`, identityPath: `operation-rename/${r.from}`, template: 'upstream-operation-rename', text: `Upstream renamed operationId ${r.from} to ${r.to}${r.route ? ` (${r.route})` : ''}; the folder is renamed as by move --name. Breaking for generated clients.`, actual: r }));
  for (const c of core.merged.conflicts) res.findings.push(makeFinding({ rule: 'SP-002', level: 'E', file: c.file, identityPath: c.identityPath, template: 'sync-conflict', text: `Sync conflict (${c.mg}) in ${c.file}${c.identityPath ? ` at ${c.identityPath}` : ''}.`, actual: c, fixability: 'manual', action: 'Resolve with apicli merge resolve.', command: `apicli merge resolve ${c.groupId ?? c.id} --take <${c.validTakes.join('|')}>` }));
  if (!core.gate!.ok) {
    return Object.assign(stop(1, `sync gate failed: ${core.gate!.differences.slice(0, 3).map((d) => `${d.kind} ${d.identityPath}`).join('; ')}`, 'gate'), { gate: core.gate });
  }
  // placement migrations and the rules the pinned placement breaks (check on the result)
  const before = await checkStore(new MemoryStore(Object.fromEntries(O)), { fallbackOnly: false });
  const after = await checkStore(new MemoryStore(Object.fromEntries(core.result)), { fallbackOnly: false });
  const known = new Set(before.findings.map((f) => `${f.rule}\0${f.location.file}\0${f.identityPath}`));
  const regress = after.findings.filter((f) => f.level === 'E' && !known.has(`${f.rule}\0${f.location.file}\0${f.identityPath}`) && !f.rule.startsWith('IN-'));
  for (const m of core.pinned.migrations) {
    const files = new Set(m.from.files);
    const refsInto = (file: string | undefined) => {
      if (!file) return false;
      if (files.has(file)) return true;
      const text = core.result.get(file);
      return !!text && [...files].some((p) => text.includes(relLink(file, p)));
    };
    const blocks = regress.filter((f) => refsInto(f.location.file));
    for (const b of blocks) { b.remediation.command = 'apicli fix --only SP-003 --write'; b.related = [...(b.related ?? []), { role: 'fix', file: `SP-003:${m.id}` }]; }
    res.findings.push(sp003Finding(m, blocks));
  }
  res.findings.push(...regress);
  const rec: SyncRecord = { schema: 'apispectree-sync-record/1', source, input: { origin, digest: inputDigest }, base: { path: store.pathFor(newSha), sha256: newSha }, splitProfile: SPLIT_PROFILE, apicliVersion: APICLI_VERSION, ...(core.lastUpstreamChange ? { lastUpstreamChange: core.lastUpstreamChange } : {}) };
  if (opts.dryRun) {
    return Object.assign(res, { status: 'dry-run' as const, exitCode: core.merged.conflicts.length ? 7 : 0, message: `dry run: ${core.merged.writes.size} write(s), ${core.merged.conflicts.length} conflict(s)`, record: { ...rec, postSyncTreeDigest: await digestOfFiles(core.result, root) } });
  }
  if (newSha === record.base.sha256 && !core.merged.writes.size) {
    return Object.assign(res, { status: 'up-to-date' as const, message: 'upstream did not change since the last sync', record });
  }
  // base first (HLD §3.3: uploaded when sync starts), then the tree, then state or record
  res.newBase.created = (await store.put(core.newBase)).created;
  if (core.merged.writes.size) applyJournaled(top, `sync-${newSha.slice(0, 12)}`, 'split --sync', 'sync', core.merged.writes);
  if (core.merged.conflicts.length) {
    if (!gitDir) return stop(2, 'sync conflicts need a git work tree for the sync state');
    const tb: Record<string, string | null> = {};
    for (const p of core.merged.writes.keys()) tb[p] = O.get(p) ?? null;
    const files: SyncSides['files'] = {};
    for (const [p, s] of core.merged.sides) files[p] = s;
    const allowed = new Set<Take>(['current', 'incoming', 'base']);
    const conflicts = core.merged.conflicts.map((c) => ({ ...c, validTakes: c.validTakes.filter((t) => allowed.has(t)) }));
    const state = newState(key, { base: record.base.sha256, input: inputDigest.slice(7), treeBefore }, conflicts, core.groups, rec);
    writeSyncState(gitDir, state, { key, root, recordPath, files, treeBefore: pending ? { ...pending.sides.treeBefore, ...tb } : tb });
    return Object.assign(res, { exitCode: 7, status: 'conflicts' as const, message: `${core.merged.conflicts.length} sync conflict(s); resolve with apicli merge resolve (record unchanged until the last one)`, record: rec });
  }
  if (gitDir && pending) removeSyncState(gitDir);
  const final = { ...rec, postSyncTreeDigest: `sha256:${await sourceDigest(new FsStore(top), root, MANIFEST)}` };
  writeRecordFile(top, recordPath, final);
  const blocking = res.findings.some((f) => f.level === 'E');
  return Object.assign(res, { exitCode: blocking ? 1 : 0, status: 'synced' as const, message: `synced: ${res.files.created.length} created, ${res.files.updated.length} updated, ${res.files.removed.length} removed, ${res.files.renamed.length} renamed`, record: final, recordWritten: true });
}

// ---------------------------------------------------------------------------------------------------------------------
// --dry-run --verify-record (DD §6.13.12)

async function verifyRecord(opts: RunSyncOptions, res: SyncResult, c: { top: string; root: string; recordPath: string; manifest: Manifest; record?: SyncRecord; inputDigest: string; input: { store: FileStore; entry: string }; store?: BaseStore }): Promise<SyncResult> {
  const fail = (exitCode: number, msg: string) => Object.assign(res, { exitCode, status: 'stopped' as const, message: msg, stopped: { reason: msg } });
  const rec = c.record;
  if (!rec?.base || !rec.postSyncTreeDigest) return fail(3, 'the record has no base or no post-sync tree digest to verify');
  if (rec.input.digest !== c.inputDigest) return fail(3, `the input does not match the recorded input digest ${rec.input.digest}`);
  if (!c.store) return fail(2, 'split.baseStore is not configured');
  // the sync commit: the oldest commit of the newest run of commits whose record has the current base
  const log = (await git(c.top, ['log', '--format=%H', '--', c.recordPath])).stdout.trim().split('\n').filter(Boolean);
  let syncCommit: string | undefined;
  for (const h of log) {
    const r = await git(c.top, ['show', `${h}:${c.recordPath}`], { allowFail: true });
    const rr = r.code === 0 ? (JSON.parse(r.stdout) as SyncRecord) : undefined;
    if (rr?.base?.sha256 === rec.base.sha256) syncCommit = h; else break;
  }
  if (!syncCommit) return fail(3, 'no commit with the recorded base (commit the sync result first)');
  const parent = (await git(c.top, ['rev-parse', `${syncCommit}^`], { allowFail: true })).stdout.trim();
  if (!parent) return fail(3, 'the sync commit has no parent');
  const gs = new GitTreeStore(c.top, parent);
  const O = await readTreeFiles(gs, c.root);
  const prevText = await gs.read(c.recordPath);
  gs.close();
  const prev = prevText ? (JSON.parse(Buffer.from(prevText).toString('utf8')) as SyncRecord) : undefined;
  let actual: string;
  if (!prev?.base) {
    actual = await digestOfFiles(O, c.root); // a first sync leaves the tree unchanged
  } else {
    const baseBytes = await c.store.get(prev.base);
    const core = await syncCore({ root: c.root, manifest: c.manifest, O, baseBytes, input: c.input, ...(opts.asOf ? { asOf: opts.asOf } : {}) });
    if (core.stopped) return fail(1, `verification sync stopped: ${core.stopped.reason}`);
    if (core.merged.conflicts.length) return fail(1, 'verification needs a sync without conflicts');
    actual = await digestOfFiles(core.result, c.root);
  }
  const ok = actual === rec.postSyncTreeDigest;
  return Object.assign(res, { exitCode: ok ? 0 : 1, status: 'verified' as const, message: ok ? 'the sync reproduces the recorded post-sync tree digest' : 'the sync does not reproduce the recorded post-sync tree digest', verify: { ok, expected: rec.postSyncTreeDigest, actual, fromCommit: parent }, record: rec });
}
