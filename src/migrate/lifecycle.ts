/**
 * Changelog, revert, baselines and archive (Migrations design §9), and element history (`aspec blame`, §12.1 T6).
 */
import { canonicalJson, clone, codePointCompare, sha256 } from '../util/canon.ts';
import { cloneState, type TreeState } from '../change/state.ts';
import type { Change, ChangelogEntry, Migration } from './types.ts';
import { applyChangePrims, endpointFor, invertPrims, stripDerived } from './model.ts';
import { compile } from './normalize.ts';
import { opDef, type ChangeSpec } from './ops/index.ts';
import { primsToJsonPatch, stripState } from './convert.ts';
import { migrationId, serializeChangelog, serializeMigration, seqString } from './file.ts';
import { appliedRefs, baseState, lastSeq, pendingPaths, readApplied, readChangelog } from './history.ts';
import { mainSince, replay } from './rebase.ts';
import { APPLIED_DIR, ARCHIVE_DIR, CHANGELOG_PATH, loadState, manifestText, PENDING_DIR, treeDigest, type Workspace } from './workspace.ts';
import { stateToFiles } from '../change/state.ts';

/** Semantic inverse of one normalized change on the state before it; undefined when an operation has none. */
function semanticInverse(c: { op: string; args: Record<string, unknown>; intents?: { kind: string; to?: string; from?: string }[] }, before: TreeState): ChangeSpec[] | undefined {
  const def = opDef(c.op);
  if (!def?.inverse) return undefined;
  const inv = def.inverse(c.args, before);
  if (!inv) return undefined;
  // successor placeholders of versionEndpoint
  return inv.map((x) => {
    const ep = x.args.endpoint;
    if (typeof ep === 'string' && ep.startsWith('@successor:')) {
      const v = c.intents?.find((i) => i.kind === 'version-endpoint');
      return { ...x, args: { ...x.args, endpoint: v?.to ?? ep } };
    }
    return x;
  });
}

export interface InverseResult { changes: Change[]; semantic: number; lowLevel: number; exact: boolean }

/**
 * Inverse changes of an applied migration (§9.2): semantic inverses where every operation has one and the result is
 * exact, otherwise JSON Patch from the recorded primitives (with `test` of every removed value).
 */
export async function inverseOf(m: Migration, before: TreeState, after: TreeState): Promise<InverseResult> {
  const norm = m.normalized ?? [];
  // states before each change
  const states: TreeState[] = [];
  const s = cloneState(before);
  for (const c of norm) { states.push(cloneState(s)); applyChangePrims(s, c.prims, { check: false }); }
  const specs: ChangeSpec[] = [];
  let semanticOk = true;
  for (let i = norm.length - 1; i >= 0; i--) {
    const inv = semanticInverse(norm[i]!, states[i]!);
    if (!inv) { semanticOk = false; break; }
    specs.push(...inv);
  }
  const target = canonicalJson([...stripState(before).files].sort((a, b) => codePointCompare(a[0], b[0])).map(([k, v]) => [k, v.value]));
  const exactOn = async (cs: Change[]) => { const r = await compile(after, cs); return !r.failures.length && canonicalJson([...stripState(r.state).files].sort((a, b) => codePointCompare(a[0], b[0])).map(([k, v]) => [k, v.value])) === target; };
  if (semanticOk) {
    const cs = specs.map((x, i) => ({ id: `c${i + 1}`, ...x }));
    if (await exactOn(cs)) return { changes: cs, semantic: cs.length, lowLevel: 0, exact: true };
  }
  // fallback: inverted primitives as JSON Patch per file (in order)
  const inv = invertPrims(norm.flatMap((c) => c.prims));
  const low: ChangeSpec[] = [];
  const cur = cloneState(after);
  let i = 0;
  while (i < inv.length) {
    const file = inv[i]!.file;
    const group = [];
    while (i < inv.length && inv[i]!.file === file) group.push(inv[i++]!);
    low.push(primsToJsonPatch(cur, file, group));
    applyChangePrims(cur, group, { check: false });
  }
  const cs = low.map((x, k) => ({ id: `c${k + 1}`, ...x }));
  return { changes: cs, semantic: 0, lowLevel: cs.length, exact: await exactOn(cs) };
}

/**
 * `aspec migrate revert <seq> --ticket <T>`: a new pending migration with the inverse changes of `seq`, rebased onto
 * the current `main` (it then goes through the normal MR flow).
 */
export async function migrateRevert(ws: Workspace, seq: string, o: { ticket: string; title?: string; write?: boolean }): Promise<{ path: string; migration: Migration; inverse: InverseResult; conflicts: number }> {
  const m = readApplied(ws, seq);
  if (!m || m.kind === 'baseline') throw new Error(`no applied migration ${seq}`);
  const prev = m.applied!.base;
  const current = await loadState(ws);
  const sAt = await baseState(ws, seq, { current });
  const sPrev = await baseState(ws, prev, { current });
  if (!sAt.state || !sPrev.state) throw new Error(`history of ${seq} cannot be reconstructed`);
  // the state just after the migration's own changes, before its derived values
  const after = cloneState(sAt.state);
  applyChangePrims(after, invertPrims(m.derived ?? []), { check: false });
  const inv = await inverseOf(m, sPrev.state, after);
  const title = o.title ?? `Revert ${seq} ${m.ticket}`;
  let rev: Migration = { migration: migrationId(o.ticket, `revert ${seq} ${m.migration}`.slice(0, 60)), ticket: o.ticket, title, base: seq, changes: inv.changes };
  const head = lastSeq(ws);
  let conflicts = 0;
  if (head !== seq) {
    const r = await replay(rev, sAt.state, current, mainSince(ws, seq), head, manifestText(ws));
    rev = r.migration;
    conflicts = r.conflicts.length;
  }
  const path = `${PENDING_DIR}/${rev.migration}.yaml`;
  if (o.write !== false) ws.writeAll(new Map([[path, serializeMigration(rev)]]), 'migrate revert');
  return { path, migration: rev, inverse: inv, conflicts };
}

/** `aspec migrate baseline`: a new baseline at a release (§9.3). Waits while migrations are pending (X9). */
export async function migrateBaseline(ws: Workspace, o: { tag?: string; commit?: string; embed?: boolean } = {}): Promise<{ seq: string; path: string }> {
  if (pendingPaths(ws).length) throw new Error('migrations are pending: apply them before creating a baseline (X9)');
  const s = await loadState(ws);
  const prev = lastSeq(ws);
  const seq = seqString(Number(prev) + 1);
  const digest = treeDigest(s);
  const name = o.tag ? `baseline-${o.tag.replace(/[^A-Za-z0-9.-]+/g, '-')}` : 'baseline';
  const m: Migration = { migration: name, ticket: 'BASELINE', title: `Baseline${o.tag ? ` ${o.tag}` : ''}`, base: prev, kind: 'baseline', changes: [], baseline: { treeDigest: digest, ...(o.commit ? { commit: o.commit } : {}), ...(o.embed ? { files: stateToFiles(s) } : {}) }, applied: { seq, base: prev, treeDigest: digest } };
  const text = serializeMigration(m);
  const path = `${APPLIED_DIR}/${seq}-${name}.yaml`;
  const cl = readChangelog(ws);
  const entry: ChangelogEntry = { seq, migration: name, ticket: 'BASELINE', title: m.title, kind: 'baseline', sha256: sha256(text), treeDigest: digest, elements: [] };
  ws.writeAll(new Map([[path, text], [CHANGELOG_PATH, serializeChangelog({ format: 1, entries: [...cl.entries, entry] })]]), 'migrate baseline');
  return { seq, path };
}

/** `migrations.archiveBefore`: move applied migrations older than `seq` to `migrations/archive/` (never the latest baseline). */
export function archiveApplied(ws: Workspace, before: string): string[] {
  const entries = readChangelog(ws).entries;
  const lastBaseline = [...entries].reverse().find((e) => e.kind === 'baseline')?.seq ?? seqString(0);
  const limit = codePointCompare(before, lastBaseline) < 0 ? before : lastBaseline;
  const writes = new Map<string, string | null>();
  for (const r of appliedRefs(ws)) {
    if (!r.path.startsWith(APPLIED_DIR + '/') || codePointCompare(r.seq, limit) >= 0) continue;
    writes.set(`${ARCHIVE_DIR}/${r.seq}-${r.id}.yaml`, ws.read(r.path)!);
    writes.set(r.path, null);
  }
  ws.writeAll(writes, 'migrate archive');
  return [...writes.keys()].filter((k) => k.startsWith(ARCHIVE_DIR));
}

// ---------------------------------------------------------------------------------------------------------------
// changelog rendering

export interface ChangelogItem { seq: string; ticket: string; title: string; migration: string; endpoints: string[]; entities: string[]; breaking: string[]; deprecated: string[]; removed: string[]; added: string[]; documentationOnly: boolean }

const DOC_KEYS = /(^|\/)(description|summary|title|example|examples)(\/|$)/;

export function changelogItems(ws: Workspace, o: { from?: string; to?: string } = {}): ChangelogItem[] {
  const out: ChangelogItem[] = [];
  for (const e of readChangelog(ws).entries) {
    if (e.kind === 'baseline') continue;
    if (o.from && codePointCompare(e.seq, o.from) <= 0) continue;
    if (o.to && codePointCompare(e.seq, o.to) > 0) continue;
    const m = readApplied(ws, e.seq);
    const norm = m?.normalized ?? [];
    const intents = norm.flatMap((c) => c.intents ?? []);
    const entities = [...new Set(e.elements.map((x) => /model\/(?:v\d+\/)?([^/]+)\//.exec(x)?.[1]).filter((x): x is string => !!x))].sort(codePointCompare);
    const item: ChangelogItem = {
      seq: e.seq, ticket: e.ticket, title: e.title, migration: e.migration, endpoints: e.endpoints ?? [], entities,
      breaking: intents.filter((i) => i.kind === 'version-endpoint').map((i) => `${(i as { to: string }).to} (new version of ${(i as { from: string }).from})`),
      deprecated: [...norm.filter((c) => c.op === 'deprecateEndpoint' && c.args.deprecated !== false).map((c) => String(c.args.endpoint)), ...intents.filter((i) => i.kind === 'version-endpoint').map((i) => (i as { from: string }).from), ...norm.filter((c) => c.op === 'deprecateField').map((c) => `${c.args.entity}.${c.args.field}`)],
      removed: norm.filter((c) => c.op === 'removeEndpoint').map((c) => String(c.args.endpoint)),
      added: norm.filter((c) => c.op === 'createEndpoint').map((c) => String(c.args.route)),
      documentationOnly: norm.length > 0 && norm.every((c) => c.prims.every((p) => DOC_KEYS.test(p.path) || p.file.endsWith('examples.yaml'))),
    };
    out.push(item);
  }
  return out;
}

/** `aspec changelog [--from] [--to] [--report md|json]`: breaking changes, deprecations and removals first. */
export function renderChangelog(ws: Workspace, o: { from?: string; to?: string; format?: 'md' | 'json'; tags?: Record<string, string> } = {}): string {
  const from = o.from && o.tags?.[o.from] ? o.tags[o.from] : o.from;
  const to = o.to && o.tags?.[o.to] ? o.tags[o.to] : o.to;
  const items = changelogItems(ws, { ...(from ? { from } : {}), ...(to ? { to } : {}) });
  if (o.format === 'json') return JSON.stringify({ from: from ?? null, to: to ?? null, items }, null, 2) + '\n';
  const L: string[] = [`# Changelog${o.from || o.to ? ` ${o.from ?? 'start'} → ${o.to ?? 'now'}` : ''}`, ''];
  const breaking = items.flatMap((i) => i.breaking.map((b) => `- ${b} — ${i.ticket} (${i.seq})`));
  const dep = items.flatMap((i) => i.deprecated.map((d) => `- ${d} — ${i.ticket} (${i.seq})`));
  const rem = items.flatMap((i) => i.removed.map((d) => `- ${d} — ${i.ticket} (${i.seq})`));
  if (breaking.length) L.push('## New major versions', '', ...breaking, '');
  if (dep.length) L.push('## Deprecations', '', ...dep, '');
  if (rem.length) L.push('## Removals', '', ...rem, '');
  const byTicket = new Map<string, ChangelogItem[]>();
  for (const i of items) byTicket.set(i.ticket, [...(byTicket.get(i.ticket) ?? []), i]);
  L.push('## By ticket', '');
  for (const [t, is] of [...byTicket].sort((a, b) => codePointCompare(a[0], b[0]))) {
    L.push(`### ${t}`, '');
    for (const i of is) L.push(`- ${i.seq} ${i.title}${i.documentationOnly ? ' (documentation only)' : ''}: ${i.endpoints.length} endpoint(s)${i.entities.length ? `; entities ${i.entities.join(', ')}` : ''}`);
    L.push('');
  }
  const byEndpoint = new Map<string, string[]>();
  for (const i of items) for (const e of i.endpoints) byEndpoint.set(e, [...(byEndpoint.get(e) ?? []), `${i.ticket} (${i.seq})`]);
  L.push('## By endpoint', '');
  for (const [e, ts] of [...byEndpoint].sort((a, b) => codePointCompare(a[0], b[0]))) L.push(`- \`${e}\`: ${ts.join(', ')}`);
  L.push('');
  const byEntity = new Map<string, string[]>();
  for (const i of items) for (const e of i.entities) byEntity.set(e, [...(byEntity.get(e) ?? []), `${i.ticket} (${i.seq})`]);
  L.push('## By entity', '');
  for (const [e, ts] of [...byEntity].sort((a, b) => codePointCompare(a[0], b[0]))) L.push(`- ${e}: ${ts.join(', ')}`);
  return L.join('\n') + '\n';
}

/** `aspec blame <file> [path]`: the migrations that changed an element (T6). */
export function elementHistory(ws: Workspace, file: string, path = ''): { seq: string; ticket: string; title: string; change: string }[] {
  const out: { seq: string; ticket: string; title: string; change: string }[] = [];
  for (const e of readChangelog(ws).entries) {
    if (e.kind === 'baseline') continue;
    const m = readApplied(ws, e.seq);
    for (const c of m?.normalized ?? []) {
      if (c.prims.some((p) => p.file === file && (path === '' || p.path === path || p.path.startsWith(path + '/') || path.startsWith(p.path + '/') || p.path === ''))) { out.push({ seq: e.seq, ticket: e.ticket, title: e.title, change: c.id }); break; }
    }
  }
  return out;
}

export { stripDerived, endpointFor, clone };
