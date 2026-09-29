/**
 * `apicli review` and `apicli impact` (HLD §5.5, §5.1; DD §6.17; mechanics M-66 to M-72). Track D2.
 *
 * Pipeline: resolve both revisions and load them without checkout (git-tree stores, `cat-file --batch`), migrate an
 * older base format in memory, bundle both with `--allof keep` and build the effective models; build the change
 * ledger (files, nodes, link lines, comments, classified API changes); assign every entry to exactly one section in
 * the order of DD §6.17.2 step 4 (rename-induced entries first, see `assignRenames`); anything left goes to
 * section 10 with a verdict warning.
 */
import { join, posix } from 'node:path';
import { canonicalJson, codePointCompare, sha256 } from '../util/canon.ts';
import { classifyChanges, worstClass } from '../compare/classify.ts';
import type { Change, ChangeClass } from '../compare/types.ts';
import { getByIdPath, readSide } from '../merge/model.ts';
import { resolveLink } from '../layout/linkGraph.ts';
import { classify } from '../layout/tree.ts';
import { buildReport, type Report } from '../report/envelope.ts';
import { contextId, fingerprint, type Finding } from '../report/types.ts';
import { GitTreeStore, sourceDigest, type RepoPath } from '../store/store.ts';
import { git } from '../vcs/git.ts';
import { parseSyncRecord, type SyncRecord } from '../split/syncRecord.ts';
import { emptySide, loadSide, MANIFEST_PATH, repoContext, resolveCommit, type RepoContext, type Side } from './sides.ts';
import { fileChanges, fileLedger, IdGen, type FileChange, type FileLedger } from './ledger.ts';
import { copyGroupItems, TEMPLATE_MARKER, templateGroupItems, templateMarks } from './copyGroups.ts';
import { impactOf } from './impact.ts';
import { mergeDecisions } from './decisions.ts';
import { BlobDigestCache, commitInfo, findDigestCommit, parseDecisionTrailers, type DigestContext } from './upstream.ts';
import { DEFAULT_MD_MAX_CHARS, renderReviewMarkdown } from './markdown.ts';
import {
  REVIEW_SCHEMA, type CheckStatus, type CopyGroupItem, type DecisionsSection, type FindingRef, type LedgerEntry, type OperationChange, type OperationItem,
  type PolicyItem, type RenameItem, type ReviewReport, type SectionId, type SharedItem, type UpstreamRecordItem, type UpstreamSection, type Verdict,
} from './types.ts';

export { renderReviewMarkdown };
export type { ReviewReport };

export interface ReviewOptions {
  /** tree directory (or any directory inside the repository when `root` is given) */
  cwd: string;
  /** base revision (in CI the merge base with the target branch) */
  base: string;
  /** head revision; default the working tree */
  head?: string;
  /** tree directory relative to `cwd` */
  root?: string;
  /** P-2: maximum Markdown size (default: manifest `review.mdMaxChars`, else 60,000) */
  mdMaxChars?: number;
  /** compute the check status section (default true) */
  check?: boolean;
  /** blob digest cache file (default `<tree>/.apispectree/cache/blobs`) */
  blobCache?: string | false;
}

const REF_LIKE = /^\.{1,2}\/.*\.yaml$/;
const APPROVAL_AREAS = new Set(['lint', 'sharing', 'bundle.stripExtensions', 'split']);

function changeText(c: Change): string {
  let p = c.operation && c.identityPath.startsWith(c.operation) ? c.identityPath.slice(c.operation.length) : c.identityPath;
  p = p.replace(/^\//, '')
    .replace(/content\/[^/]*~1[^/]*\/schema\/?/g, '')
    .replace(/responses\/([^/]+)/g, 'response $1')
    .replace(/requestBody/g, 'request body')
    .replace(/properties\/([^/[]+)/g, 'property $1')
    .replace(/\/items(?=\/|$)/g, '[]')
    .replace(/parameters\[([^\]]+)\]/g, 'parameter $1')
    .replace(/enum\[v:([^\]]+)\]/g, 'enum value $1')
    .replace(/\//g, ' → ');
  const act = c.action === 'add' ? 'added' : c.action === 'remove' ? 'removed' : c.action === 'reorder' ? 'reordered' : 'changed';
  return `${p || '(operation)'}: ${c.rule ?? 'change'} ${act} (${c.class})`;
}

interface Ctx {
  o: ReviewOptions;
  rc: RepoContext;
  base: Side;
  head: Side;
  baseCommit: string;
  headCommit?: string;
  ids: IdGen;
  changes: FileChange[];
  ledgers: Map<RepoPath, FileLedger>;
  all: LedgerEntry[];
  api: { entry: LedgerEntry; change: Change }[];
  renameMap: Map<RepoPath, RepoPath>;
}

function assign(e: LedgerEntry, section: SectionId, item: string): void {
  if (e.section) throw new Error(`ledger entry ${e.id} assigned twice (${e.section}, ${section})`);
  e.section = section;
  e.item = item;
}

const unclaimed = (es: LedgerEntry[]) => es.filter((e) => !e.section);

/** Build the ledger (DD §6.17.2 steps 1–3). */
function buildLedger(c: Ctx): void {
  c.changes = fileChanges(c.base, c.head);
  c.renameMap = new Map(c.changes.filter((x) => x.status === 'renamed').map((x) => [x.fromPath!, x.path]));
  for (const ch of c.changes) {
    const fl = fileLedger(ch, c.base, c.head, c.ids, c.renameMap);
    c.ledgers.set(ch.path, fl);
    c.all.push(fl.fileEntry, ...fl.entries);
  }
  if (c.base.model && c.head.model) {
    for (const ch of classifyChanges(c.base.model, c.head.model)) {
      const whole = ch.operation !== undefined && ch.identityPath === ch.operation && (ch.action === 'add' || ch.action === 'remove');
      const entry: LedgerEntry = {
        id: c.ids.make('api', ch.identityPath, ch.action, ch.rule), kind: 'api', identityPath: ch.identityPath, action: ch.action, class: ch.class,
        ...(ch.operation ? { operation: ch.operation } : {}), ...(ch.rule ? { rule: ch.rule } : {}), ...(ch.direction ? { direction: ch.direction } : {}),
        ...(!whole && ch.before !== undefined ? { before: ch.before } : {}), ...(!whole && ch.after !== undefined ? { after: ch.after } : {}),
      };
      c.all.push(entry);
      c.api.push({ entry, change: ch });
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// section 7 (evaluated first): renames and rename-induced edits

function assignRenames(c: Ctx): RenameItem[] {
  const items = new Map<string, RenameItem>();
  const byTarget = new Map<RepoPath, RenameItem>();
  const opRenames = new Map<string, string>();
  for (const ch of c.changes) {
    if (ch.status !== 'renamed') continue;
    const bf = c.base.tree.file(ch.fromPath!), hf = c.head.tree.file(ch.path);
    const opFrom = bf?.operationId, opTo = hf?.operationId;
    let key: string, item: RenameItem;
    if (opFrom && opTo && opFrom !== opTo && (bf?.kind === 'operation' || bf?.kind === 'local-example' || bf?.kind === 'local-schema' && c.base.tree.schemaByFile.get(ch.fromPath!)?.name === c.head.tree.schemaByFile.get(ch.path)?.name)) {
      key = `op\u0000${opFrom}\u0000${opTo}`;
      opRenames.set(opFrom, opTo);
      item = items.get(key) ?? { id: c.ids.make('rename', key), kind: 'operation', from: opFrom, to: opTo, nameChanged: true, breakingForGeneratedClients: true, entries: [] };
    } else {
      const nb = c.base.tree.schemaByFile.get(ch.fromPath!)?.name, nh = c.head.tree.schemaByFile.get(ch.path)?.name;
      const isSchema = nb !== undefined && nh !== undefined;
      const nameChanged = isSchema ? nb !== nh : posix.basename(ch.fromPath!) !== posix.basename(ch.path) && ch.kind !== 'local-example';
      key = `file\u0000${ch.fromPath}\u0000${ch.path}`;
      item = items.get(key) ?? { id: c.ids.make('rename', key), kind: isSchema ? 'schema' : 'file', from: isSchema && nameChanged ? nb! : ch.fromPath!, to: isSchema && nameChanged ? nh! : ch.path, nameChanged, breakingForGeneratedClients: nameChanged && isSchema, entries: [] };
    }
    items.set(key, item);
    byTarget.set(ch.path, item);
    const fe = c.ledgers.get(ch.path)!.fileEntry;
    assign(fe, 'renames', item.id);
    item.entries.push(fe.id);
  }
  if (!items.size) return [];
  for (const fl of c.ledgers.values()) {
    const fromFile = fl.change.fromPath ?? fl.change.path;
    for (const e of fl.entries) {
      if (e.section) continue;
      let target: RenameItem | undefined;
      if (e.kind === 'link' && e.action === 'retargeted') target = byTarget.get(e.link!.target);
      else if (e.kind === 'node' && e.action === 'replace' && typeof e.before === 'string' && typeof e.after === 'string') {
        if (REF_LIKE.test(e.before) && REF_LIKE.test(e.after)) {
          const to = c.renameMap.get(resolveLink(fromFile, e.before));
          if (to && to === resolveLink(fl.change.path, e.after)) target = byTarget.get(to);
        } else if (opRenames.get(e.before) === e.after) {
          target = [...items.values()].find((x) => x.kind === 'operation' && x.from === e.before && x.to === e.after);
        }
      }
      if (target) { assign(e, 'renames', target.id); target.entries.push(e.id); }
    }
  }
  for (const { entry, change } of c.api) {
    if (change.rule === 'operationId' && typeof change.before === 'string' && opRenames.get(change.before) === change.after) {
      const t = [...items.values()].find((x) => x.kind === 'operation' && x.from === change.before)!;
      assign(entry, 'renames', t.id);
      t.entries.push(entry.id);
    }
  }
  return [...items.values()].sort((a, b) => codePointCompare(a.from, b.from) || codePointCompare(a.to, b.to));
}

// ---------------------------------------------------------------------------------------------------------------------
// section 2: policy and provenance

function manifestArea(p: string): string {
  const segs = p.split('/');
  if (segs[0] === 'bundle' && segs[1] === 'stripExtensions') return 'bundle.stripExtensions';
  return ['lint', 'sharing', 'split'].includes(segs[0]!) ? segs[0]! : 'other';
}

function assignPolicy(c: Ctx): PolicyItem[] {
  const items: PolicyItem[] = [];
  const add = (it: Omit<PolicyItem, 'id' | 'entries'>, es: LedgerEntry[]) => {
    const id = c.ids.make('policy', it.type, it.file, it.subject ?? '');
    for (const e of es) assign(e, 'policy', id);
    items.push({ id, ...it, entries: es.map((e) => e.id) });
  };
  const groupOfLink = (file: RepoPath, kind: string | undefined, target: RepoPath) => (kind === 'copy-of' || kind === 'derived-from' ? target : file);
  for (const fl of c.ledgers.values()) {
    const ch = fl.change;
    if (ch.kind === 'manifest') {
      const es = unclaimed(fl.entries);
      es.forEach((e, k) => {
        const area = manifestArea(e.identityPath ?? '');
        add({ type: 'manifest', file: ch.path, subject: e.identityPath ?? '', area, ...(e.before !== undefined ? { before: e.before } : {}), ...(e.after !== undefined ? { after: e.after } : {}), approvalRequired: APPROVAL_AREAS.has(area) },
          k === 0 && !fl.fileEntry.section && !fl.fileEntry.formattingOnly ? [fl.fileEntry, e] : [e]);
      });
      if (!fl.fileEntry.section && !fl.fileEntry.formattingOnly) add({ type: 'manifest', file: ch.path, subject: '(file)', area: 'other', approvalRequired: ch.status === 'removed' }, [fl.fileEntry]);
      continue;
    }
    if (ch.kind === 'template-file') {
      if (fl.fileEntry.section) continue;
      const rel = c.head.tree.relOf(ch.path);
      const tpl = rel.split('/')[1] ?? '';
      const ops = new Set<string>();
      for (const s of [c.head, c.base]) for (const f of s.tree.operationFiles()) for (const m of templateMarks(f.value).values()) if (m.split('/')[0] === tpl && f.operationId) ops.add(f.operationId);
      add({ type: 'template-file', file: ch.path, subject: tpl, approvalRequired: true, operations: [...ops].sort(codePointCompare) }, [fl.fileEntry, ...unclaimed(fl.entries)]);
      continue;
    }
    for (const e of unclaimed(fl.entries)) {
      if (e.kind === 'link') {
        const t = e.link!.target;
        const group = groupOfLink(ch.path, e.link!.before ?? e.link!.after, t);
        if (e.action === 'removed') {
          const withFile = !c.head.files.has(t);
          add({ type: withFile ? 'link-removed-with-file' : 'link-removed', file: ch.path, subject: t, before: e.link!.before, group, approvalRequired: !withFile }, [e]);
        } else if (e.action === 'added') {
          const withFile = !c.base.files.has(t) && !c.renameMap.has(t);
          add({ type: withFile ? 'link-added-with-file' : 'link-added', file: ch.path, subject: t, after: e.link!.after, group, approvalRequired: false }, [e]);
        } else if (e.action === 'kind-changed') {
          add({ type: 'link-kind-changed', file: ch.path, subject: t, before: e.link!.before, after: e.link!.after, group, approvalRequired: false }, [e]);
        }
        continue;
      }
      if (e.kind === 'node' && (ch.kind === 'operation' || ch.kind === 'local-schema' || ch.kind === 'shared-enum' || ch.kind === 'shared-type' || ch.kind === 'shared-error')) {
        const ip = e.identityPath ?? '';
        if (ip !== TEMPLATE_MARKER && !ip.endsWith('/' + TEMPLATE_MARKER)) continue;
        const parent = ip === TEMPLATE_MARKER ? '' : ip.slice(0, -TEMPLATE_MARKER.length - 1);
        const headDoc = fl.headDoc?.ok ? fl.headDoc.value : undefined;
        const parentExists = getByIdPath(headDoc, fl.rootCtx, parent) !== undefined;
        if (e.action === 'remove' && !parentExists) continue; // the whole part was removed: per operation
        const type = e.action === 'remove' ? 'template-marker-removed' : e.action === 'add' ? 'template-marker-added' : 'template-marker-changed';
        add({ type, file: ch.path, subject: parent || '/', ...(e.before !== undefined ? { before: e.before } : {}), ...(e.after !== undefined ? { after: e.after } : {}), approvalRequired: type === 'template-marker-removed' }, [e]);
      }
    }
  }
  return items;
}

// ---------------------------------------------------------------------------------------------------------------------
// section 3: upstream

/**
 * A commit in the range that wrote a different post-sync digest into the same record and is not an ancestor of the
 * sync commit: two syncs from different inputs were merged (TC-E25-14), so the kept record does not describe the
 * upstream change of the other branch and the section must be `unverified`.
 */
async function competingSync(c: Ctx, headRev: string, recordPath: RepoPath, syncCommit: string, digest: string): Promise<string | undefined> {
  const full = c.rc.prefix ? `${c.rc.prefix}/${recordPath}` : recordPath;
  const touched = (await git(c.rc.top, ['rev-list', '--full-history', `${c.baseCommit}..${headRev}`, '--', full])).stdout.split('\n').filter(Boolean);
  for (const x of touched) {
    if (x === syncCommit) continue;
    const s = new GitTreeStore(c.rc.top, x);
    try {
      const b = await s.read(full);
      const d = b ? parseSyncRecord(Buffer.from(b).toString('utf8')).record?.postSyncTreeDigest : undefined;
      if (!d || d === digest) continue;
    } finally { s.close(); }
    const anc = await git(c.rc.top, ['merge-base', '--is-ancestor', x, syncCommit], { allowFail: true });
    if (anc.code !== 0) return x;
  }
  return undefined;
}

async function assignUpstream(c: Ctx, stats: { hits: number; misses: number }): Promise<UpstreamSection | null> {
  const recordChanges = c.changes.filter((x) => x.kind === 'sync-record');
  if (!recordChanges.length) return null;
  const cacheFile = c.o.blobCache === false ? undefined : c.o.blobCache ?? join(c.rc.cwd, '.apispectree', 'cache', 'blobs');
  const cache = new BlobDigestCache(cacheFile);
  const dctx: DigestContext = { cwd: c.rc.top, cache, prefix: c.rc.prefix };
  const records: UpstreamRecordItem[] = [];
  const sec: UpstreamSection = { verified: true, records, entries: [] };
  let bound: string | undefined;
  try {
    for (const ch of recordChanges) {
      const fl = c.ledgers.get(ch.path)!;
      const text = ch.head?.text ?? ch.base!.text;
      const rec: SyncRecord | undefined = parseSyncRecord(text).record;
      const id = c.ids.make('upstream', ch.path);
      const item: UpstreamRecordItem = { id, file: ch.path, source: rec?.source ?? c.head.tree.file(ch.path)?.name ?? '', verified: false, walk: { commits: 0, blobHits: 0, blobMisses: 0 }, decisions: [] };
      records.push(item);
      for (const e of [fl.fileEntry, ...unclaimed(fl.entries)]) if (!e.section) { assign(e, 'upstream', id); sec.entries.push(e.id); }
      if (!ch.head || !rec) { item.reason = ch.head ? 'record does not parse' : 'record removed'; continue; }
      if (rec.postSyncTreeDigest) item.postSyncTreeDigest = rec.postSyncTreeDigest;
      if (rec.lastUpstreamChange) { item.summary = rec.lastUpstreamChange.summary; item.changes = rec.lastUpstreamChange.changes; }
      if (!rec.postSyncTreeDigest) { item.reason = 'record has no postSyncTreeDigest'; continue; }
      const headRev = c.headCommit ?? (await resolveCommit(c.rc.cwd, 'HEAD')) ?? c.baseCommit;
      const w = await findDigestCommit(dctx, c.baseCommit, headRev, rec.postSyncTreeDigest, c.head.tree.root, MANIFEST_PATH);
      item.walk = { commits: w.walked, blobHits: w.hits, blobMisses: w.misses };
      stats.hits += w.hits; stats.misses += w.misses;
      let commit = w.commit;
      if (!commit && !c.headCommit) {
        const d = await sourceDigest(c.head.store, c.head.tree.root, MANIFEST_PATH);
        if (d === rec.postSyncTreeDigest) commit = 'working-tree';
      }
      if (!commit) { item.reason = 'no commit in the range has the post-sync digest (amended or rewritten sync)'; continue; }
      const competing = commit === 'working-tree' ? undefined : await competingSync(c, headRev, ch.path, commit, rec.postSyncTreeDigest);
      if (competing) { item.reason = `a competing sync record (commit ${competing}) was merged; the kept record cannot account for it`; continue; }
      item.verified = true;
      item.syncCommit = commit;
      if (commit !== 'working-tree') item.decisions = parseDecisionTrailers((await commitInfo(c.rc.cwd, commit)).message);
      // the latest verified sync bounds the section
      if (!bound || commit === 'working-tree') bound = commit;
      else {
        const r = await git(c.rc.cwd, ['merge-base', '--is-ancestor', bound, commit], { allowFail: true }).catch(() => ({ code: 1 }));
        if (r.code === 0) bound = commit;
      }
    }
  } finally { cache.save(); }
  sec.verified = records.every((r) => r.verified);
  if (!sec.verified || !bound) return sec;
  // entries whose head state already existed at the sync commit belong to the upstream section
  const syncSide = bound === 'working-tree' || bound === c.headCommit ? c.head : await loadSide(c.rc, { rev: 'sync', commit: bound });
  try {
    const target = records.find((r) => r.syncCommit === bound)!.id;
    for (const fl of c.ledgers.values()) {
      const ch = fl.change;
      const sFile = syncSide.files.get(ch.path);
      const sameFile = ch.head ? sFile?.sha256 === ch.head.sha256 : sFile === undefined;
      const sDoc = sFile && !sameFile && fl.headDoc ? readSide(sFile.text, fl.rootCtx) : undefined;
      for (const e of [fl.fileEntry, ...fl.entries]) {
        if (e.section) continue;
        let up = sameFile;
        if (!up && e.kind === 'node' && sDoc?.ok && fl.headDoc?.ok) {
          const hv = getByIdPath(fl.headDoc.value, fl.rootCtx, e.identityPath ?? '');
          const sv = getByIdPath(sDoc.value, fl.rootCtx, e.identityPath ?? '');
          up = canonicalJson(hv ?? null) === canonicalJson(sv ?? null) && (hv === undefined) === (sv === undefined);
        }
        if (up) { assign(e, 'upstream', target); sec.entries.push(e.id); }
      }
    }
    const sm = syncSide.model, hm = c.head.model;
    if (sm && hm) {
      for (const { entry, change } of c.api) {
        if (entry.section) continue;
        let up: boolean;
        if (change.operation) up = sm.operations.get(change.operation)?.hash === hm.operations.get(change.operation)?.hash;
        else if (change.identityPath.startsWith('components/securitySchemes/')) {
          const n = change.identityPath.split('/')[2]!;
          up = sm.schemes.get(n)?.hash === hm.schemes.get(n)?.hash;
        } else up = sm.root.hash === hm.root.hash;
        if (up) { assign(entry, 'upstream', target); sec.entries.push(entry.id); }
      }
    }
  } finally { if (syncSide !== c.head) syncSide.close(); }
  return sec;
}

// ---------------------------------------------------------------------------------------------------------------------
// section 4: shared

function assignShared(c: Ctx): SharedItem[] {
  const items: SharedItem[] = [];
  const changedPaths = new Set(c.changes.filter((x) => x.status !== 'removed').map((x) => x.path));
  for (const fl of c.ledgers.values()) {
    const ch = fl.change;
    const rel = c.head.tree.relOf(ch.path);
    if (!rel.startsWith('shared/')) continue;
    const id = c.ids.make('shared', ch.path);
    const es = unclaimed([fl.fileEntry, ...fl.entries]);
    const item = impactOf(c.base, c.head, ch, changedPaths, id, []);
    if (ch.kind === 'security-scheme') {
      const n = c.head.tree.file(ch.path)?.name ?? c.base.tree.file(ch.fromPath ?? ch.path)?.name;
      for (const { entry } of c.api) if (!entry.section && n && (entry.identityPath === `components/securitySchemes/${n}` || entry.identityPath?.startsWith(`components/securitySchemes/${n}/`))) es.push(entry);
    }
    for (const e of es) assign(e, 'shared', id);
    item.entries = es.map((e) => e.id);
    if (!es.length && ch.status === 'renamed') continue;
    items.push(item);
  }
  return items;
}

// ---------------------------------------------------------------------------------------------------------------------
// section 6: per operation

function opOfPath(c: Ctx, p: RepoPath, fromPath?: RepoPath): string | undefined {
  const f = c.head.tree.file(p) ?? c.base.tree.file(fromPath ?? p);
  if (f?.operationId) return f.operationId;
  const rel = c.head.tree.relOf(p);
  if (rel === 'openapi.yaml') return '#document';
  if (rel.startsWith('exports/')) return '#exports';
  const cls = classify(rel, c.head.tree.manifest.layout.templates);
  return cls.op;
}

function assignOperations(c: Ctx, groups: CopyGroupItem[]): OperationItem[] {
  const items = new Map<string, OperationItem>();
  const partial = !c.base.model || !c.head.model;
  const get = (op: string): OperationItem => {
    let it = items.get(op);
    if (!it) {
      it = { id: c.ids.make('operation', op), operationId: op, status: 'files-only', class: partial ? 'unknown' : 'none', changes: [], copyGroups: [], files: [], entries: [] };
      items.set(op, it);
    }
    return it;
  };
  for (const fl of c.ledgers.values()) {
    const op = opOfPath(c, fl.change.path, fl.change.fromPath);
    if (!op) continue;
    const es = unclaimed([fl.fileEntry, ...fl.entries]);
    if (!es.length) continue;
    const it = get(op);
    if (!it.files.includes(fl.change.path)) it.files.push(fl.change.path);
    for (const e of es) { assign(e, 'operations', it.id); it.entries.push(e.id); }
  }
  const routeToOp = (r: string) => c.head.model?.operationIds.get(r) ?? c.base.model?.operationIds.get(r) ?? r;
  for (const { entry, change } of c.api) {
    if (entry.section) continue;
    const op = change.operation ? routeToOp(change.operation) : '#document';
    const it = get(op);
    if (change.operation) it.route = change.operation;
    assign(entry, 'operations', it.id);
    it.entries.push(entry.id);
    const oc: OperationChange = { identityPath: change.identityPath, action: change.action, class: change.class, text: changeText(change),
      ...(change.rule ? { rule: change.rule } : {}), ...(change.direction ? { direction: change.direction } : {}), ...(entry.before !== undefined ? { before: entry.before } : {}), ...(entry.after !== undefined ? { after: entry.after } : {}) };
    it.changes.push(oc);
    if (change.operation && change.identityPath === change.operation && (change.action === 'add' || change.action === 'remove')) it.status = change.action === 'add' ? 'added' : 'removed';
  }
  for (const it of items.values()) {
    if (it.status === 'files-only' && it.changes.length) it.status = 'changed';
    if (it.status === 'files-only' && it.operationId[0] !== '#') {
      const inHead = [...c.head.tree.operations.keys()].includes(it.operationId), inBase = c.base.tree.operations.has(it.operationId);
      if (inHead && !inBase) it.status = 'added'; else if (!inHead && inBase) it.status = 'removed';
    }
    if (it.changes.length) it.class = (worstClass(it.changes.map((x) => x.class)) ?? 'none');
    const opEnt = c.head.tree.operations.get(it.operationId) ?? c.base.tree.operations.get(it.operationId);
    if (opEnt?.file) it.file = opEnt.file;
    if (!it.route && opEnt?.route) it.route = opEnt.route.kind === 'path' ? `${opEnt.route.method} ${opEnt.route.path}` : `webhook ${opEnt.route.method} ${opEnt.route.name}`;
    const firstLine = it.file ? c.all.find((e) => it.entries.includes(e.id) && e.file === it.file && e.line)?.line : undefined;
    if (it.file) it.line = firstLine ?? 1;
    for (const g of groups) {
      const ms = [...(g.identical?.members ?? []), ...g.variants.flatMap((v) => v.members)];
      if (ms.some((m) => m.operationId === it.operationId)) it.copyGroups.push(g.id);
    }
    it.files.sort(codePointCompare);
  }
  return [...items.values()].sort((a, b) => codePointCompare(a.operationId, b.operationId));
}

// ---------------------------------------------------------------------------------------------------------------------
// section 9: check status

async function checkStatus(c: Ctx): Promise<CheckStatus> {
  if (c.o.check === false) return { engine: 'skipped', newFindings: [], resolvedFindings: [] };
  let engine: CheckStatus['engine'] = 'fallback';
  const run = async (s: Side): Promise<Finding[]> => {
    try {
      const m = (await import('../lint/check.ts')) as { runCheck?: (t: unknown, o: Record<string, unknown>) => Promise<{ findings: Finding[] }> };
      if (m.runCheck) { const r = await m.runCheck(s.tree, { engine: 'none', noCache: true }); engine = 'runCheck'; return r.findings; }
    } catch { /* fall back */ }
    engine = 'fallback';
    return s.tree.findings;
  };
  const bf = c.base.info.state === 'no-tree' ? [] : await run(c.base);
  const hf = await run(c.head);
  const map = (p: string) => c.renameMap.get(p) ?? p;
  const fp = (f: Finding, m?: (p: string) => string) => fingerprint(f.rule, m ? m(f.location.file ?? '') : f.location.file ?? '', f.identityPath ?? f.location.pointer ?? '', contextId(f.context));
  const bset = new Map(bf.map((f) => [fp(f, map), f]));
  const hset = new Map(hf.map((f) => [fp(f), f]));
  const ref = (f: Finding): FindingRef => ({ id: f.id, rule: f.rule, level: f.level, ...(f.location.file ? { file: f.location.file } : {}), text: f.message.text });
  const byKey = (a: FindingRef, b: FindingRef) => codePointCompare(a.rule, b.rule) || codePointCompare(a.file ?? '', b.file ?? '') || codePointCompare(a.id, b.id);
  return {
    engine,
    newFindings: [...hset].filter(([k]) => !bset.has(k)).map(([, f]) => ref(f)).sort(byKey),
    resolvedFindings: [...bset].filter(([k]) => !hset.has(k)).map(([, f]) => ref(f)).sort(byKey),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// verdict

function verdictOf(c: Ctx, r: Omit<ReviewReport, 'verdict' | 'stats'>): Verdict {
  const formatting = c.all.filter((e) => e.section === 'verdict');
  const initialImport = c.base.info.state === 'no-tree';
  const partial = r.status === 'incomplete';
  const apis = c.api.map((x) => x.change);
  const routes = new Map<string, 'added' | 'removed' | 'changed'>();
  for (const ch of apis) {
    if (!ch.operation) continue;
    const whole = ch.identityPath === ch.operation && (ch.action === 'add' || ch.action === 'remove');
    if (whole) routes.set(ch.operation, ch.action === 'add' ? 'added' : 'removed');
    else if (!routes.has(ch.operation)) routes.set(ch.operation, 'changed');
  }
  let ops = { added: 0, removed: 0, changed: 0 };
  for (const s of routes.values()) ops[s]++;
  if (partial) {
    ops = { added: 0, removed: 0, changed: 0 };
    for (const it of r.operations) if (it.operationId[0] !== '#') ops[it.status === 'added' ? 'added' : it.status === 'removed' ? 'removed' : 'changed']++;
  }
  const classes: ChangeClass[] = apis.map((x) => x.class);
  if (r.renames.some((x) => x.breakingForGeneratedClients)) classes.push('breaking');
  const w = worstClass(classes);
  const highestClass: Verdict['highestClass'] = partial ? 'unknown' : !w ? 'none' : w === 'annotation' ? 'documentation-only' : w;
  const treeOnly = r.renames.filter((x) => !x.nameChanged).reduce((n, x) => n + x.entries.length, 0) + (r.upstream?.records.length ?? 0);
  const noApiChange = !partial && apis.length === 0 && !r.renames.some((x) => x.nameChanged);
  const unclassifiedWarning = r.unclassified.length > 0;
  const parts: string[] = [];
  if (initialImport) parts.push('initial import');
  if (partial) parts.push(`partial: ${r.partialReason ?? 'incomplete'}`);
  if (noApiChange) parts.push('no API change');
  else {
    const n = (k: number, s: string) => `${k} operation${k === 1 ? '' : 's'} ${s}`;
    parts.push([n(ops.added, 'added'), n(ops.removed, 'removed'), n(ops.changed, 'changed')].join(', '));
    parts.push(`highest change class: ${highestClass}`);
  }
  if (formatting.length || treeOnly) parts.push(`no API change: ${formatting.length} formatting-only file${formatting.length === 1 ? '' : 's'}, ${treeOnly} tree-only change${treeOnly === 1 ? '' : 's'}`);
  if (r.policyApprovalRequired) parts.push('policy change needs code-owner approval');
  if (unclassifiedWarning) parts.push(`WARNING: ${r.unclassified.length} unclassified change${r.unclassified.length === 1 ? '' : 's'} (section 10)`);
  return {
    text: parts.join('; '), initialImport, partial, operations: ops, highestClass, noApiChange,
    noApiChangeCounts: { formatting: formatting.length, treeOnly }, policyApprovalRequired: r.policyApprovalRequired, unclassifiedWarning, entries: formatting.map((e) => e.id),
  };
}

// ---------------------------------------------------------------------------------------------------------------------

async function openSides(o: { cwd: string; base: string; head?: string; root?: string; model?: boolean; timings?: Record<string, number> }): Promise<{ rc: RepoContext; base: Side; head: Side; baseCommit: string; headCommit?: string }> {
  const rc = await repoContext(o.cwd, o.root);
  const baseCommit = await resolveCommit(rc.cwd, o.base);
  if (!baseCommit) throw new Error(`cannot resolve base revision ${o.base}`);
  const headCommit = o.head ? await resolveCommit(rc.cwd, o.head) : undefined;
  if (o.head && !headCommit) throw new Error(`cannot resolve head revision ${o.head}`);
  const tm = o.timings ? { timings: o.timings } : {};
  const base = await loadSide(rc, { rev: o.base, commit: baseCommit, ...(o.model === false ? { model: false } : {}), ...tm });
  const head = await loadSide(rc, { rev: o.head ?? 'working-tree', ...(headCommit ? { commit: headCommit } : {}), ...(o.model === false ? { model: false } : {}), ...tm });
  return { rc, base, head, baseCommit, ...(headCommit ? { headCommit } : {}) };
}

/** `apicli review`: the review report between two revisions (HLD §5.5). */
export async function runReview(o: ReviewOptions): Promise<ReviewReport> {
  const t0 = performance.now();
  const phases: Record<string, number> = {};
  let tp = performance.now();
  const lap = (k: string) => { phases[k] = Math.round(performance.now() - tp); tp = performance.now(); };
  const s = await openSides({ ...o, timings: phases });
  tp = performance.now();
  let base = s.base;
  if (base.info.state === 'no-tree') { base.close(); base = await emptySide(o.base, s.baseCommit); }
  const c: Ctx = { o, rc: s.rc, base, head: s.head, baseCommit: s.baseCommit, ...(s.headCommit ? { headCommit: s.headCommit } : {}), ids: new IdGen(), changes: [], ledgers: new Map(), all: [], api: [], renameMap: new Map() };
  try {
    buildLedger(c);
    lap('ledger');
    // formatting-only files count in the verdict (DD §6.17.2 step 4)
    for (const fl of c.ledgers.values()) if (fl.fileEntry.formattingOnly && fl.change.status === 'modified' && fl.change.kind !== 'sync-record') assign(fl.fileEntry, 'verdict', 'verdict');
    const renames = assignRenames(c);
    const policy = assignPolicy(c);
    lap('renames+policy');
    const stats = { hits: 0, misses: 0 };
    const upstream = await assignUpstream(c, stats);
    lap('upstream');
    const shared = assignShared(c);
    lap('shared');
    const cg = copyGroupItems({ base: c.base, head: c.head, ledgers: c.ledgers, claimed: (e) => !!e.section, ids: c.ids });
    for (const [id, es] of cg.claims) for (const e of es) assign(e, 'copyGroups', id);
    const tg = templateGroupItems({ base: c.base, head: c.head, ledgers: c.ledgers, claimed: (e) => !!e.section, ids: c.ids });
    for (const [id, es] of tg.claims) for (const e of es) assign(e, 'copyGroups', id);
    const copyGroups = [...cg.items, ...tg.items];
    lap('copyGroups');
    const operations = assignOperations(c, copyGroups);
    lap('operations');
    const decisions: DecisionsSection = { merges: [], sync: [] };
    const headRev = c.headCommit ?? (await resolveCommit(c.rc.cwd, 'HEAD'));
    if (headRev) decisions.merges = await mergeDecisions({ cwd: c.rc.top, prefix: c.rc.prefix, base: c.baseCommit, head: headRev, linkGraph: c.head.linkGraph, ids: c.ids });
    for (const r of upstream?.records ?? []) if (r.verified && r.syncCommit) decisions.sync.push({ commit: r.syncCommit, decisions: r.decisions });
    const unclassifiedEntries = c.all.filter((e) => !e.section);
    for (const e of unclassifiedEntries) assign(e, 'unclassified', 'unclassified');
    lap('decisions');
    const checkSt = await checkStatus(c);
    lap('check');
    const partialReason = [c.base.info, c.head.info].filter((x) => x.state === 'unbundled' || x.state === 'migration-failed').map((x) => x.reason).join('; ');
    const policyApprovalRequired = policy.some((p) => p.approvalRequired);
    const rest: Omit<ReviewReport, 'verdict' | 'stats'> = {
      schema: REVIEW_SCHEMA, base: c.base.info, head: c.head.info, status: partialReason ? 'incomplete' : 'complete', ...(partialReason ? { partialReason } : {}),
      policyApprovalRequired, policy, upstream, shared, copyGroups, operations, renames, decisions, checkStatus: checkSt, unclassified: unclassifiedEntries, ledger: c.all,
      mdMaxChars: o.mdMaxChars ?? c.head.tree.manifest.review?.mdMaxChars ?? DEFAULT_MD_MAX_CHARS,
    };
    const verdict = verdictOf(c, rest);
    return { ...rest, verdict, stats: { files: c.changes.length, nodes: c.all.filter((e) => e.kind !== 'api' && e.kind !== 'file').length, apiChanges: c.api.length, ms: Math.round(performance.now() - t0), phases } } as ReviewReport;
  } finally { c.base.close(); c.head.close(); }
}

/** The report envelope (HLD §5.6) for `review --report json`. Review informs; it never gates (exit 0). */
export function reviewEnvelope(r: ReviewReport, args: string[] = []): Report {
  const rep = buildReport({
    command: 'review', arguments: args, findings: [], informOnly: true,
    extra: {
      changes: r.ledger.filter((e) => e.kind === 'api'), copyGroups: r.copyGroups, policyApprovalRequired: r.policyApprovalRequired,
      upstream: r.upstream ? { verified: r.upstream.verified, records: r.upstream.records } : null, data: r,
    },
  });
  if (r.status === 'incomplete') rep.status = 'incomplete';
  return rep;
}

// ---------------------------------------------------------------------------------------------------------------------
// impact

export interface ImpactOptions {
  cwd: string;
  root?: string;
  /** files to analyse (tree-relative or repository paths); default: every changed file under shared/ */
  files?: string[];
  /** base revision (`--since`); default HEAD */
  since?: string;
  /** head revision; default the working tree */
  head?: string;
}

export interface ImpactReport {
  base: string;
  head: string;
  items: SharedItem[];
  /** operation-local files: always their own operation */
  local: { file: string; operationId: string }[];
}

/** `apicli impact`: operations reached by changed shared files, their classification and linked copies. */
export async function runImpact(o: ImpactOptions): Promise<ImpactReport> {
  const s = await openSides({ cwd: o.cwd, base: o.since ?? 'HEAD', ...(o.head ? { head: o.head } : {}), ...(o.root ? { root: o.root } : {}) });
  let base = s.base;
  if (base.info.state === 'no-tree') { base.close(); base = await emptySide(o.since ?? 'HEAD', s.baseCommit); }
  const head = s.head;
  try {
    const changes = fileChanges(base, head);
    const want = o.files?.map((f) => f.replace(/\\/g, '/').replace(/^\.\//, ''));
    const selected = new Map<RepoPath, FileChange>();
    for (const ch of changes) {
      if (want ? want.includes(ch.path) || want.includes(ch.fromPath ?? '') : head.tree.relOf(ch.path).startsWith('shared/')) selected.set(ch.path, ch);
    }
    for (const w of want ?? []) {
      if (selected.has(w) || !head.files.has(w)) continue;
      const hf = head.files.get(w)!;
      selected.set(w, { path: w, status: 'modified', kind: (await import('./ledger.ts')).kindOfPath(head.tree, w), head: hf, ...(base.files.get(w) ? { base: base.files.get(w)! } : {}) });
    }
    const changedPaths = new Set(changes.filter((x) => x.status !== 'removed').map((x) => x.path));
    const ids = new IdGen();
    const items: SharedItem[] = [];
    const local: ImpactReport['local'] = [];
    for (const ch of [...selected.values()].sort((a, b) => codePointCompare(a.path, b.path))) {
      const rel = head.tree.relOf(ch.path);
      if (rel.startsWith('operations/')) {
        const op = head.tree.file(ch.path)?.operationId ?? base.tree.file(ch.fromPath ?? ch.path)?.operationId;
        if (op) local.push({ file: ch.path, operationId: op });
        continue;
      }
      items.push(impactOf(base, head, ch, changedPaths, ids.make('impact', ch.path), []));
    }
    return { base: o.since ?? 'HEAD', head: o.head ?? 'working-tree', items, local };
  } finally { base.close(); head.close(); }
}

/** Stable digest of a report's content (tests compare runs). */
export function reviewDigest(r: ReviewReport): string {
  const { stats: _s, ...rest } = r;
  void _s;
  return sha256(canonicalJson(rest));
}

