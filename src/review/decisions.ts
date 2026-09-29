/**
 * Merge and sync decisions (DD §6.17.5, proposal P-13). Track D2.
 *
 * For every merge commit in `<base>..<head>`, the semantic merge of its two parents is re-run in memory on the
 * parents' blobs (no checkout, no merge state): it reproduces the automatic decisions and the conflict list. Each
 * conflict's committed value is compared with the base, current and incoming values to infer the chosen side; the
 * person comes from `Apispectree-Decision` trailers, else the commit author.
 */
import { canonicalJson, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { mergeFile } from '../merge/engine.ts';
import { fileKindFromPath } from '../merge/kind.ts';
import { getByIdPath, readSide } from '../merge/model.ts';
import { CatFileBatch, git } from '../vcs/git.ts';
import type { LinkGraph } from '../layout/linkGraph.ts';
import { commitInfo, lsTree, parseDecisionTrailers } from './upstream.ts';
import type { IdGen } from './ledger.ts';
import type { MergeConflictDecision, MergeDecisionItem } from './types.ts';

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null) && (a === undefined) === (b === undefined);

/** Infer the resolution of a conflict from the committed value (DD §6.17.5 step 2). */
export function inferTake(committed: unknown, values: Partial<Record<'base' | 'current' | 'incoming', unknown>>): MergeConflictDecision['take'] {
  if (same(committed, values.current)) return 'current';
  if (same(committed, values.incoming)) return 'incoming';
  if ('base' in values && same(committed, values.base)) return 'base';
  const c = values.current, i = values.incoming;
  if (Array.isArray(committed) && Array.isArray(c) && Array.isArray(i)) {
    const k = (xs: unknown[]) => new Set(xs.map((x) => canonicalJson(x)));
    const got = k(committed), want = new Set([...k(c), ...k(i)]);
    if (got.size === want.size && [...want].every((x) => got.has(x))) return 'both';
  }
  if (isPlainObject(committed) && isPlainObject(c) && isPlainObject(i)) {
    const keys = new Set([...Object.keys(c), ...Object.keys(i)]);
    if (Object.keys(committed).length === keys.size && [...keys].every((key) => key in committed && (same(committed[key], c[key]) || same(committed[key], i[key])))) return 'both';
  }
  return 'custom';
}

export interface DecisionInput {
  cwd: string;
  /** tree directory relative to the repository root ('' at the root) */
  prefix: string;
  base: string;
  head: string;
  /** link graph used to group conflicts of one copy group (head tree) */
  linkGraph?: LinkGraph;
  ids: IdGen;
}

export async function mergeDecisions(i: DecisionInput): Promise<MergeDecisionItem[]> {
  const merges = (await git(i.cwd, ['rev-list', '--reverse', '--merges', `${i.base}..${i.head}`])).stdout.split('\n').filter(Boolean);
  if (!merges.length) return [];
  const batch = new CatFileBatch(i.cwd);
  const pre = i.prefix ? i.prefix + '/' : '';
  const text = async (oid: string | undefined) => (oid ? Buffer.from((await batch.read(oid)) ?? Buffer.alloc(0)).toString('utf8') : undefined);
  const out: MergeDecisionItem[] = [];
  try {
    for (const m of merges) {
      const info = await commitInfo(i.cwd, m);
      const trailers = parseDecisionTrailers(info.message);
      const item: MergeDecisionItem = { id: i.ids.make('merge', m), commit: m, parents: info.parents, author: info.author, conflicts: [], auto: [], skipped: [] };
      out.push(item);
      if (info.parents.length !== 2) { item.skipped.push({ file: '', reason: `octopus merge with ${info.parents.length} parents is not replayed` }); continue; }
      const [p1, p2] = info.parents as [string, string];
      const mbr = await git(i.cwd, ['merge-base', p1, p2], { allowFail: true });
      const mb = mbr.code === 0 ? mbr.stdout.trim() : undefined;
      const [tb, t1, t2, tm] = await Promise.all([mb ? lsTree(i.cwd, mb) : Promise.resolve(new Map<string, string>()), lsTree(i.cwd, p1), lsTree(i.cwd, p2), lsTree(i.cwd, m)]);
      const paths = [...new Set([...t1.keys(), ...t2.keys()])].filter((p) => p.startsWith(pre) && p.endsWith('.yaml')).sort(codePointCompare);
      for (const full of paths) {
        const ob = tb.get(full), o1 = t1.get(full), o2 = t2.get(full);
        if (o1 === o2 || o1 === ob || o2 === ob) continue; // changed on at most one side
        const rel = full.slice(pre.length);
        const kind = fileKindFromPath(rel);
        if (kind === 'unknown') { item.skipped.push({ file: rel, reason: 'not a tree YAML file' }); continue; }
        if (!o1 || !o2) { item.skipped.push({ file: rel, reason: 'modify/delete (file-level conflict)' }); continue; }
        const r = mergeFile(await text(ob), (await text(o1))!, (await text(o2))!, kind, { file: full });
        const committedText = await text(tm.get(full));
        const rootCtx = rootContextForKind(kind);
        const committed = committedText === undefined ? undefined : readSide(committedText, rootCtx);
        for (const e of r.events) if (e.kind === 'auto' || e.kind === 'paired') item.auto.push({ rule: e.rule ?? '', file: rel, identityPath: e.identityPath, ...(e.detail ? { detail: e.detail } : {}), ...(e.side ? { side: e.side } : {}) });
        for (const c of r.conflicts) {
          const values = (c.values ?? {}) as Partial<Record<'base' | 'current' | 'incoming', unknown>>;
          const cv = committed?.ok ? getByIdPath(committed.value, rootCtx, c.identityPath) : undefined;
          const take = committed?.ok ? inferTake(cv, values) : 'custom';
          const t = trailers.find((x) => x.conflictId === c.id);
          item.conflicts.push({
            id: c.id, rule: c.rule, file: rel, identityPath: c.identityPath, take, by: t ? t.by : info.author, byTrailer: !!t,
            classification: c.classification, values: values as Record<string, unknown>,
          });
        }
      }
      item.conflicts = groupConflicts(item.conflicts, i.linkGraph);
    }
  } finally { batch.close(); }
  return out;
}

/** Conflict groups (HLD §6.4): members of one copy group with equal rule, identity path, values and take. */
function groupConflicts(cs: MergeConflictDecision[], lg?: LinkGraph): MergeConflictDecision[] {
  if (!lg) return cs;
  const byKey = new Map<string, MergeConflictDecision[]>();
  const out: MergeConflictDecision[] = [];
  for (const c of cs) {
    const origin = lg.groupOf.get(c.file);
    if (!origin) { out.push(c); continue; }
    const k = [origin, c.rule, c.identityPath, canonicalJson(c.values ?? {}), c.take, c.by].join('\u0000');
    byKey.set(k, [...(byKey.get(k) ?? []), c]);
  }
  for (const [k, g] of byKey) {
    if (g.length === 1) { out.push(g[0]!); continue; }
    const origin = k.split('\u0000')[0]!;
    const first = g[0]!;
    out.push({ ...first, groupId: sha256(`group${origin}${first.identityPath}`).slice(0, 12), members: g.map((x) => x.file).sort(codePointCompare) });
  }
  return out.sort((a, b) => codePointCompare(a.file, b.file) || codePointCompare(a.identityPath, b.identityPath));
}
