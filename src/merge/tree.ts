/**
 * Tree-level merge `apicli merge` (DD §6.14.9, HLD §6.4; M-53, M-54).
 *
 * Runs after git stopped (or before committing a clean merge): recomputes renames per side, rewrites references that
 * the other side added to old names, replays edits git could not pair with a rename, applies the modify/delete rule,
 * runs the post-merge check against both parents (with rename-mapped fingerprints, P-12), groups conflicts of copy
 * groups and writes the merge state.
 */
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { canonicalJson, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { parseYaml, findConflictMarkers } from '../yaml/parse.ts';
import { serializeDoc } from '../yaml/serialize.ts';
import { replaceRef, setAt } from '../yaml/edit.ts';
import { loadManifest, withDefaults } from '../layout/manifest.ts';
import { buildLinkGraph, relativeLink, resolveLink } from '../layout/linkGraph.ts';
import { resolveTreeRef, buildGraph, reach } from '../graph/graph.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { FsStore, GitTreeStore, type RepoPath } from '../store/store.ts';
import { git } from '../vcs/git.ts';
import { detectOperation, findGitDir, type Operation, type OperationKey } from '../vcs/opstate.ts';
import type { Finding } from '../report/types.ts';
import { conflictId, mergeFile } from './engine.ts';
import { classifyConflictSides, directionOfPath, directionsOfUses } from './classify.ts';
import { diffValues } from './diff.ts';
import { sim } from './diff.ts';
import { fileKindFromPath } from './kind.ts';
import { readSide } from './model.ts';
import { checkStore, isBlocking, mappedFingerprint, regressionRule } from './check.ts';
import { loadState, saveState, withLock, type ConflictGroup, type MergeState } from './state.ts';
import type { Conflict, MergeEvent } from './types.ts';

export type Role = 'current' | 'incoming';

export interface OpContext {
  gitDir: string;
  op: Operation;
  revs: { current: string; incoming: string; base: string };
  /** index stage holding each role (DD §6.14.11: in a rebase stage 2 holds %A = incoming) */
  stageOf: Record<Role, 2 | 3>;
  root: string;
}

export interface MergeRunOptions { stage?: boolean; by?: string }

export interface MergeRunResult {
  exitCode: number;
  exitReason: 'success' | 'findings' | 'merge-conflicts' | 'config';
  message?: string;
  operation?: OperationKey;
  labels?: Operation['labels'];
  conflicts: Conflict[];
  groups: ConflictGroup[];
  events: MergeEvent[];
  findings: Finding[];
  renames: { current: [string, string][]; incoming: [string, string][] };
  notes: string[];
  staged: string[];
  written: string[];
}

const hasMarkers = (t: string) => findConflictMarkers(t).length > 0;

async function revParse(cwd: string, rev: string): Promise<string> {
  return (await git(cwd, ['rev-parse', '--verify', `${rev}^{commit}`])).stdout.trim();
}

export async function operationContext(cwd: string): Promise<OpContext | { error: string; exit: number }> {
  const gitDir = findGitDir(cwd, {});
  if (!gitDir) return { error: 'not a git work tree', exit: 2 };
  const op = detectOperation(gitDir, {});
  if (op.heads > 1) return { error: 'octopus merges are not supported (more than one MERGE_HEAD)', exit: 2 };
  let revs: OpContext['revs'];
  const k = op.key;
  switch (k.kind) {
    case 'merge': {
      const cur = await revParse(cwd, 'HEAD');
      const inc = await revParse(cwd, k.MERGE_HEAD!);
      const mb = (await git(cwd, ['merge-base', cur, inc])).stdout.trim().split('\n')[0]!;
      revs = { current: cur, incoming: inc, base: mb };
      break;
    }
    case 'rebase': {
      const cur = await revParse(cwd, k.REBASE_HEAD!);
      revs = { current: cur, incoming: await revParse(cwd, 'HEAD'), base: await revParse(cwd, `${cur}^`) };
      break;
    }
    case 'cherry-pick': {
      const c = await revParse(cwd, k.CHERRY_PICK_HEAD!);
      revs = { current: await revParse(cwd, 'HEAD'), incoming: c, base: await revParse(cwd, `${c}^`) };
      break;
    }
    case 'revert': {
      const c = await revParse(cwd, k.REVERT_HEAD!);
      revs = { current: await revParse(cwd, 'HEAD'), incoming: await revParse(cwd, `${c}^`), base: c };
      break;
    }
    default:
      return { error: 'no merge, rebase, cherry-pick or revert in progress', exit: 2 };
  }
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).stdout.trim();
  let root = 'api';
  const mp = join(top, 'apispectree.yaml');
  if (existsSync(mp) && !hasMarkers(readFileSync(mp, 'utf8'))) {
    const m = loadManifest(readFileSync(mp, 'utf8'));
    root = (m.manifest ?? withDefaults({ name: 'api' })).layout.root.replace(/\/$/, '');
  }
  return { gitDir, op, revs, stageOf: k.kind === 'rebase' ? { current: 3, incoming: 2 } : { current: 2, incoming: 3 }, root };
}

export interface Unmerged { path: string; stages: Partial<Record<1 | 2 | 3, { mode: string; sha: string }>> }

export async function unmergedEntries(cwd: string): Promise<Unmerged[]> {
  const out = (await git(cwd, ['ls-files', '-u', '-z'])).stdout;
  const m = new Map<string, Unmerged>();
  for (const rec of out.split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [mode, sha, stage] = rec.slice(0, tab).split(' ');
    const p = rec.slice(tab + 1);
    const u = m.get(p) ?? { path: p, stages: {} };
    u.stages[Number(stage) as 1 | 2 | 3] = { mode: mode!, sha: sha! };
    m.set(p, u);
  }
  return [...m.values()].sort((a, b) => codePointCompare(a.path, b.path));
}

interface NameStatus { status: string; path: string; from?: string }

async function nameStatus(cwd: string, base: string, rev: string, root: string): Promise<NameStatus[]> {
  const out = (await git(cwd, ['diff', '--find-renames', '-z', '--name-status', base, rev, '--', root])).stdout.split('\0');
  const res: NameStatus[] = [];
  for (let i = 0; i < out.length;) {
    const st = out[i++];
    if (!st) continue;
    if (st.startsWith('R') || st.startsWith('C')) { const from = out[i++]!; const to = out[i++]!; res.push({ status: st[0]!, from, path: to }); }
    else res.push({ status: st[0]!, path: out[i++]! });
  }
  return res;
}

async function showBlob(cwd: string, spec: string): Promise<string | undefined> {
  const r = await git(cwd, ['show', spec], { allowFail: true });
  return r.code === 0 ? r.stdout : undefined;
}

function valueOfText(t: string | undefined, kind: string): unknown {
  if (t === undefined) return undefined;
  const s = readSide(t, rootContextForKind(kind));
  return s.ok ? s.value : undefined;
}

export interface Rename { from: string; to: string; side: Role; pairedBy: 'git' | 'apicli'; identity: boolean; score: number }

/** Renames of one side against the base (git's pairing plus apicli's identity/similarity pairing, DD §6.14.9 step 3). */
export async function sideRenames(cwd: string, ctx: OpContext, side: Role): Promise<{ renames: Rename[]; deleted: string[]; added: string[] }> {
  const ns = await nameStatus(cwd, ctx.revs.base, ctx.revs[side], ctx.root);
  const renames: Rename[] = [];
  for (const r of ns.filter((x) => x.status === 'R')) {
    const kb = fileKindFromPath(r.from!);
    const bv = valueOfText(await showBlob(cwd, `${ctx.revs.base}:${r.from}`), kb);
    const sv = valueOfText(await showBlob(cwd, `${ctx.revs[side]}:${r.path}`), fileKindFromPath(r.path));
    const score = sim(bv, sv);
    renames.push({ from: r.from!, to: r.path, side, pairedBy: 'git', identity: kb === fileKindFromPath(r.path) && score >= 0.6, score });
  }
  const deleted = ns.filter((x) => x.status === 'D').map((x) => x.path);
  const added = ns.filter((x) => x.status === 'A').map((x) => x.path);
  // apicli pairing of renames git did not pair (heavy edits): same kind, similarity >= 0.6, greedy by score
  const cands: { d: string; a: string; score: number }[] = [];
  for (const d of deleted) {
    const kd = fileKindFromPath(d);
    if (kd === 'unknown') continue;
    const bv = valueOfText(await showBlob(cwd, `${ctx.revs.base}:${d}`), kd);
    for (const a of added) {
      if (fileKindFromPath(a) !== kd) continue;
      const sv = valueOfText(await showBlob(cwd, `${ctx.revs[side]}:${a}`), kd);
      const score = sim(bv, sv);
      if (score >= 0.6) cands.push({ d, a, score });
    }
  }
  cands.sort((x, y) => y.score - x.score || codePointCompare(x.d, y.d) || codePointCompare(x.a, y.a));
  const usedD = new Set<string>();
  const usedA = new Set<string>();
  for (const c of cands) {
    if (usedD.has(c.d) || usedA.has(c.a)) continue;
    usedD.add(c.d);
    usedA.add(c.a);
    renames.push({ from: c.d, to: c.a, side, pairedBy: 'apicli', identity: true, score: c.score });
  }
  return { renames, deleted: deleted.filter((d) => !usedD.has(d)), added: added.filter((a) => !usedA.has(a)) };
}

/** Old path → new path map (files and inferred directory renames). */
export function relocationMap(renames: Rename[]): (p: string) => string {
  const files = new Map<string, string>();
  const dirs = new Map<string, string>();
  for (const r of renames) {
    if (!r.identity) continue;
    files.set(r.from, r.to);
    // infer a directory rename when the file keeps its relative position under a renamed operation folder
    const mf = /^(.*\/operations\/[^/]+)\/(.*)$/.exec(r.from);
    const mt = /^(.*\/operations\/[^/]+)\/(.*)$/.exec(r.to);
    if (mf && mt && mf[1] !== mt[1] && (mf[2] === mt[2] || mf[2]!.split('/')[0] === mt[2]!.split('/')[0])) dirs.set(mf[1]!, mt[1]!);
  }
  return (p: string) => {
    const f = files.get(p);
    if (f) return f;
    for (const [from, to] of dirs) if (p.startsWith(from + '/')) return to + p.slice(from.length);
    return p;
  };
}

function writeAtomic(abs: string, text: string): void {
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs + '.apicli-tmp', text);
  renameSync(abs + '.apicli-tmp', abs);
}

/** Rewrite references (and link lines, discriminator mappings, link operationIds) that point at old names (DD §6.14.9 step 3). */
export async function rewriteReferences(cwd: string, top: string, tree: Tree, mapPath: (p: string) => string, opRenames: Map<string, string>): Promise<{ file: string; count: number }[]> {
  const g = buildGraph(tree);
  const byFile = new Map<string, ((d: ReturnType<typeof parseYaml>['doc']) => void)[]>();
  const add = (f: string, e: (d: ReturnType<typeof parseYaml>['doc']) => void) => byFile.set(f, [...(byFile.get(f) ?? []), e]);
  for (const e of g.edges) {
    if (e.kind === 'link-operation') {
      if (!e.to && e.name && opRenames.has(e.name)) { const nn = opRenames.get(e.name)!; add(e.from, (d) => setAt(d, e.path, nn)); }
      continue;
    }
    if (e.error !== 'missing' || e.kind === 'security-requirement') continue;
    const target = resolveTreeRef(tree, e.from, e.raw).to;
    if (!target) continue;
    const nt = mapPath(target);
    if (nt === target || !tree.file(nt)) continue;
    const nr = relativeLink(e.from, nt);
    if (e.path[e.path.length - 1] === '$ref') add(e.from, (d) => replaceRef(d, e.path, nr));
    else add(e.from, (d) => setAt(d, e.path, nr));
  }
  // related-schema link lines in headers
  const headerEdits = new Map<string, { kind: string; target: string }[]>();
  for (const f of tree.files.values()) {
    const h = f.header ?? f.parsed?.header;
    if (!h || !h.links.length) continue;
    let changed = false;
    const links = h.links.map((l) => {
      const t = resolveLink(f.path, l.target);
      if (tree.file(t)) return { kind: l.kind, target: l.target };
      const nt = mapPath(t);
      if (nt !== t && tree.file(nt)) { changed = true; return { kind: l.kind, target: relativeLink(f.path, nt) }; }
      return { kind: l.kind, target: l.target };
    });
    if (changed) { headerEdits.set(f.path, links); if (!byFile.has(f.path)) byFile.set(f.path, []); }
  }
  const out: { file: string; count: number }[] = [];
  for (const [file, edits] of [...byFile].sort((a, b) => codePointCompare(a[0], b[0]))) {
    const tf = tree.file(file);
    if (!tf?.parsed || !tf.parsed.ok) continue;
    const doc = tf.parsed.doc;
    for (const e of edits) e(doc);
    const links = headerEdits.get(file) ?? tf.parsed.header.links.map((l) => ({ kind: l.kind, target: l.target }));
    const text = serializeDoc(doc, rootContextForKind(tf.kind), { comments: tf.parsed.header.comments, links: links as never, malformed: tf.parsed.header.malformed });
    if (text !== tf.text) { writeAtomic(join(top, file), text); out.push({ file, count: edits.length + (headerEdits.has(file) ? 1 : 0) }); }
  }
  return out;
}

/** Paths still referenced by a tree (edges resolved even when the target is missing). */
function referencedPaths(tree: Tree): Set<string> {
  const g = buildGraph(tree);
  const s = new Set<string>();
  for (const e of g.edges) {
    if (e.to) s.add(e.to);
    else if (e.kind !== 'link-operation' && e.kind !== 'security-requirement') {
      const t = resolveTreeRef(tree, e.from, e.raw).to;
      if (t) s.add(t);
    }
  }
  for (const f of tree.files.values()) for (const l of (f.header ?? f.parsed?.header)?.links ?? []) s.add(resolveLink(f.path, l.target));
  return s;
}

const DOC_KINDS = new Set(['text']);
/** Documentation-only change: text nodes, examples payloads, comments (comments do not change values). */
export function documentationOnly(base: unknown, side: unknown, rootCtx: string): boolean {
  const ch = diffValues(base, side, rootCtx);
  return ch.every((c) => DOC_KINDS.has(c.kind as string) || c.ctx === 'Text' || /(^|\/)examples(\[|\/|$)/.test(c.identityPath) || c.parentCtx === 'Example' && c.identityPath.endsWith('value'));
}

function mkConflict(p: Partial<Conflict> & Pick<Conflict, 'rule' | 'file' | 'identityPath'>): Conflict {
  return {
    kind: 'conflict', id: conflictId(p.rule, p.file, p.identityPath), validTakes: [], classification: { current: 'unclassified', incoming: 'unclassified' }, state: 'open', ...p,
  } as Conflict;
}

/** Copy identity of a conflict value: `$ref`s to members of a copy group are replaced by the origin path (DD §6.14.9 groups). */
function copyIdentity(v: unknown, file: string, groupOf: Map<string, string>): unknown {
  if (Array.isArray(v)) return v.map((x) => copyIdentity(x, file, groupOf));
  if (isPlainObject(v)) {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string' && !x.includes('#')) { const t = resolveLink(file, x); o[k] = groupOf.get(t) ?? t; }
      else o[k] = copyIdentity(x, file, groupOf);
    }
    return o;
  }
  return v;
}

/** Conflict groups (M-54): same rule and identity path, equal values under copy identity, files in one copy group. */
export function computeGroups(conflicts: Conflict[], tree: Tree): ConflictGroup[] {
  const lg = buildLinkGraph(tree);
  const buckets = new Map<string, Conflict[]>();
  for (const c of conflicts) {
    if (c.state !== 'open') continue;
    const origin = lg.groupOf.get(c.file);
    if (!origin) continue;
    const vals = copyIdentity(c.values ?? {}, c.file, lg.groupOf);
    const key = `${origin}\u0000${c.rule}\u0000${c.identityPath}\u0000${canonicalJson(vals)}`;
    buckets.set(key, [...(buckets.get(key) ?? []), c]);
  }
  const groups: ConflictGroup[] = [];
  for (const [key, cs] of buckets) {
    if (cs.length < 2) continue;
    const [origin, rule, identityPath] = key.split('\u0000') as [string, string, string];
    const id = sha256(`group${origin}${identityPath}`).slice(0, 12);
    groups.push({ id, origin, rule, identityPath, members: cs.map((c) => c.id).sort() });
    for (const c of cs) c.groupId = id;
  }
  return groups.sort((a, b) => codePointCompare(a.id, b.id));
}

/** `apicli merge` (DD §6.14.9). */
export async function runMerge(cwd: string, opts: MergeRunOptions = {}): Promise<MergeRunResult> {
  const empty = (exitCode: number, message: string): MergeRunResult => ({ exitCode, exitReason: 'config', message, conflicts: [], groups: [], events: [], findings: [], renames: { current: [], incoming: [] }, notes: [], staged: [], written: [] });
  const oc = await operationContext(cwd);
  if ('error' in oc) return empty(oc.exit, oc.error);
  const ctx = oc;
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'])).stdout.trim();
  return withLock(ctx.gitDir, async () => {
    const notes: string[] = [];
    const { state, stale } = loadState(ctx.gitDir, ctx.op.key, ctx.op.labels);
    if (stale) notes.push(`stale merge state for ${JSON.stringify(stale)} set aside`);
    state.labels = ctx.op.labels;
    const events: MergeEvent[] = [];
    const written: string[] = [];
    const treeConflicts: Conflict[] = [];
    const unmerged = await unmergedEntries(cwd);
    const um = new Map(unmerged.map((u) => [u.path, u]));
    // 3. renames
    const rc = await sideRenames(cwd, ctx, 'current');
    const ri = await sideRenames(cwd, ctx, 'incoming');
    const all = [...rc.renames, ...ri.renames];
    // MG-008: renamed differently on both sides
    for (const a of rc.renames) {
      const b = ri.renames.find((x) => x.from === a.from && x.to !== a.to);
      if (b) treeConflicts.push(mkConflict({ rule: 'MG-008', file: a.from, identityPath: '', values: { base: a.from, current: a.to, incoming: b.to }, validTakes: ['current', 'incoming', 'base'], related: [a.to, b.to] }));
    }
    const mg008 = new Set(treeConflicts.map((c) => c.file));
    // replay of renames git did not pair (modify/delete on the old path)
    for (const r of all.filter((x) => x.pairedBy === 'apicli' && !mg008.has(x.from))) {
      const u = um.get(r.from);
      const other: Role = r.side === 'current' ? 'incoming' : 'current';
      if (!u || !u.stages[1] || !u.stages[ctx.stageOf[other]] || u.stages[ctx.stageOf[r.side]]) continue;
      const kind = fileKindFromPath(r.to);
      const baseText = await showBlob(cwd, `:1:${r.from}`);
      const otherText = await showBlob(cwd, `:${ctx.stageOf[other]}:${r.from}`);
      const renamedText = existsSync(join(top, r.to)) ? readFileSync(join(top, r.to), 'utf8') : await showBlob(cwd, `${ctx.revs[r.side]}:${r.to}`);
      if (baseText === undefined || otherText === undefined || renamedText === undefined) continue;
      const res = r.side === 'current'
        ? mergeFile(baseText, renamedText, otherText, kind, { file: r.to })
        : mergeFile(baseText, otherText, renamedText, kind, { file: r.to });
      writeAtomic(join(top, r.to), res.text);
      await git(cwd, ['rm', '-q', '--cached', '--ignore-unmatch', '--', r.from]);
      rmSync(join(top, r.from), { force: true });
      um.delete(r.from);
      written.push(r.to);
      events.push({ kind: 'auto', rule: 'MG-011', file: r.to, identityPath: '', detail: `rename-replayed ${r.from} -> ${r.to} (${r.side} renamed, ${other} edited; sim ${r.score.toFixed(2)})`, side: r.side });
      state.files[r.to] = { events: res.events, conflicts: res.conflicts.map((c) => c.id) };
      for (const c of res.conflicts) { state.conflicts[c.id] = c; treeConflicts.push(c); }
    }
    // rewrite references the other side added to old names
    const mapPath = relocationMap(all.filter((x) => !mg008.has(x.from)));
    const opRenames = new Map<string, string>();
    for (const r of all) {
      const a = /\/operations\/([^/]+)\//.exec(r.from);
      const b = /\/operations\/([^/]+)\//.exec(r.to);
      if (a && b && a[1] !== b[1] && r.identity) opRenames.set(decodeURIComponent(a[1]!), decodeURIComponent(b[1]!));
    }
    const merged0 = await loadTree(new FsStore(top));
    for (const w of await rewriteReferences(cwd, top, merged0, mapPath, opRenames)) {
      written.push(w.file);
      events.push({ kind: 'auto', rule: 'MG-011', file: w.file, identityPath: '', detail: `references-rewritten (${w.count})` });
    }
    // 4. modify/delete
    for (const u of [...um.values()]) {
      if (mg008.has(u.path) || !u.stages[1]) continue;
      const hasC = !!u.stages[ctx.stageOf.current];
      const hasI = !!u.stages[ctx.stageOf.incoming];
      if (hasC === hasI) continue;
      const deleting: Role = hasC ? 'incoming' : 'current';
      const modifying: Role = hasC ? 'current' : 'incoming';
      const kind = fileKindFromPath(u.path);
      const rootCtx = rootContextForKind(kind);
      const baseText = await showBlob(cwd, `:1:${u.path}`);
      const modText = await showBlob(cwd, `:${ctx.stageOf[modifying]}:${u.path}`);
      const delStore = new GitTreeStore(cwd, ctx.revs[deleting]);
      const stillReferenced = referencedPaths(await loadTree(delStore)).has(u.path);
      delStore.close();
      const bv = valueOfText(baseText, kind);
      const mv = valueOfText(modText, kind);
      const docOnly = bv !== undefined && mv !== undefined && documentationOnly(bv, mv, rootCtx);
      if (!stillReferenced && docOnly) {
        await git(cwd, ['rm', '-q', '-f', '--', u.path]);
        um.delete(u.path);
        events.push({ kind: 'auto', rule: 'MG-011', file: u.path, identityPath: '', detail: `deletion-wins (${deleting} deleted; ${modifying} changed documentation only, discarded)`, values: { base: bv, [modifying]: mv } });
      } else {
        treeConflicts.push(mkConflict({
          rule: 'MG-002', file: u.path, identityPath: '', values: { ...(bv !== undefined ? { base: bv } : {}), [modifying]: mv },
          validTakes: ['current', 'incoming', 'base'], detail: `file-level modify/delete (${deleting} deleted${stillReferenced ? '; still referenced on the deleting side' : ''}${docOnly ? '' : `; ${modifying} changed more than documentation`})`,
        }));
      }
    }
    // 5. post-merge check against both parents (P-12)
    const merged = await checkStore(new FsStore(top));
    // files that still hold conflict markers (IN-004) cannot be checked: every finding located in them (e.g. TR-002
    // "not an Operation Object" because the file does not parse) or pointing at them is a consequence of the open text
    // conflict, not a regression, and is left to the re-check after that conflict is resolved
    const markerFiles = new Set(merged.findings.filter((f) => f.rule === 'IN-004' && f.location.file).map((f) => f.location.file!));
    const dependsOnMarkers = (f: Finding) => (!!f.location.file && markerFiles.has(f.location.file)) || (f.related ?? []).some((x) => !!x.file && markerFiles.has(x.file));
    const blocking = merged.findings.filter(isBlocking).filter((f) => !f.rule.startsWith('IN-') && !dependsOnMarkers(f));
    let findings = merged.findings;
    if (blocking.length) {
      const cs = new GitTreeStore(cwd, ctx.revs.current);
      const is = new GitTreeStore(cwd, ctx.revs.incoming);
      const curCheck = await checkStore(cs);
      const incCheck = await checkStore(is);
      cs.close();
      is.close();
      const mapCur = relocationMap(ri.renames); // current's paths as renamed by incoming
      const mapInc = relocationMap(rc.renames);
      const known = new Set([...curCheck.findings.map((f) => mappedFingerprint(f, mapCur)), ...incCheck.findings.map((f) => mappedFingerprint(f, mapInc))]);
      for (const f of blocking) {
        if (known.has(mappedFingerprint(f))) continue;
        const rule = regressionRule(f);
        treeConflicts.push(mkConflict({
          rule, file: f.location.file ?? '', identityPath: `${f.identityPath ?? f.location.pointer ?? ''}#${f.rule}`, underlying: f.rule,
          values: { ...(f.actual !== undefined ? { current: f.actual } : {}) }, detail: f.message.text, related: (f.related ?? []).map((x) => x.file ?? '').filter(Boolean),
        }));
      }
      findings = merged.findings;
    }
    // record tree-level conflicts, recompute groups over all open conflicts
    for (const c of treeConflicts) {
      state.conflicts[c.id] = { ...c, ...(state.conflicts[c.id]?.state === 'resolved' ? { state: 'resolved', resolution: state.conflicts[c.id]!.resolution } : {}) } as Conflict;
      const f = state.files[c.file] ?? { events: [], conflicts: [] };
      if (!f.conflicts.includes(c.id)) f.conflicts.push(c.id);
      state.files[c.file] = f;
    }
    for (const e of events) { const f = state.files[e.file] ?? { events: [], conflicts: [] }; f.events.push(e); state.files[e.file] = f; }
    const mergedTree = await loadTree(new FsStore(top));
    refineClassifications(Object.values(state.conflicts), mergedTree);
    const allConflicts = Object.values(state.conflicts);
    const groups = computeGroups(allConflicts, mergedTree);
    state.groups = Object.fromEntries(groups.map((g) => [g.id, g]));
    if (notes.length) state.notes = [...(state.notes ?? []), ...notes];
    saveState(ctx.gitDir, state);
    // 7. --stage
    const staged: string[] = [];
    if (opts.stage) staged.push(...(await stageResolved(cwd, top, state, [...unmerged.map((u) => u.path), ...written])));
    const open = Object.values(state.conflicts).filter((c) => c.state === 'open');
    const blockingNow = findings.filter(isBlocking);
    const exit = open.length ? { exitCode: 7, exitReason: 'merge-conflicts' as const } : blockingNow.length ? { exitCode: 1, exitReason: 'findings' as const } : { exitCode: 0, exitReason: 'success' as const };
    return {
      ...exit, operation: ctx.op.key, labels: ctx.op.labels, conflicts: Object.values(state.conflicts).sort((a, b) => codePointCompare(a.file, b.file) || codePointCompare(a.identityPath, b.identityPath)),
      groups, events, findings, renames: { current: rc.renames.map((r) => [r.from, r.to]), incoming: ri.renames.map((r) => [r.from, r.to]) }, notes: [...(state.notes ?? [])], staged, written,
    };
  });
}

/** `git add` every candidate tree file with no open conflict and no markers (HLD §6.4 step 6). */
export async function stageResolved(cwd: string, top: string, state: MergeState, candidates: string[]): Promise<string[]> {
  const openFiles = new Set(Object.values(state.conflicts).filter((c) => c.state === 'open').map((c) => c.file));
  const staged: string[] = [];
  for (const p of [...new Set(candidates)].sort(codePointCompare)) {
    if (openFiles.has(p)) continue;
    const abs = join(top, p);
    if (existsSync(abs)) {
      if (hasMarkers(readFileSync(abs, 'utf8'))) continue;
      await git(cwd, ['add', '--', p]);
    } else await git(cwd, ['add', '-A', '--', p]).catch(() => undefined);
    staged.push(p);
  }
  return staged;
}


/**
 * Refine the driver's per-side classification of schema-file conflicts with the directions that reach the file in the
 * merged tree (the driver sees one file and records the worst class over both directions).
 */
export function refineClassifications(conflicts: Conflict[], tree: Tree): void {
  const todo = conflicts.filter((c) => c.state === 'open' && c.values && c.identityPath && !c.identityPath.includes('#') && fileKindFromPath(c.file) !== 'operation');
  if (!todo.length) return;
  const uses = reach(tree, buildGraph(tree));
  for (const c of todo) {
    const u = uses.get(c.file);
    const dirs = u && u.size ? directionsOfUses(u) : directionOfPath(c.identityPath);
    if (!dirs?.length) continue;
    c.classification = classifyConflictSides(c.identityPath, c.values ?? {}, undefined, dirs);
  }
}
