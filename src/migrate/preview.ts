/**
 * Preview and change report (Migrations design §5.1 step 3, §8.2): the result tree generated from base + migration,
 * bundles, the per-endpoint change report linked to change IDs, the model diff (with an ER diagram before and after),
 * renderers (md, json, html), the read-only `.aspec/preview/` directory with its digest (MI-018) and `--watch`.
 */
import * as fs from 'node:fs';
import { join } from 'node:path';
import { canonicalJson, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { stateToFiles, treeOfState, type TreeState } from '../change/state.ts';
import { bundleTree } from '../bundle/bundle.ts';
import { buildModel, normalizeRoute } from '../compare/model.ts';
import { classifyChanges, worstClass } from '../compare/classify.ts';
import type { Change as ClassChange, ChangeClass } from '../compare/types.ts';
import { classifyModel } from '../layout/tree.ts';
import type { Finding } from '../report/types.ts';
import type { Migration, NormChange } from './types.ts';
import { materialize, stampLabel, type MaterializeResult } from './apply.ts';
import { entitiesOf, resolvedEndpointsOf, stripDerived, viewRefOf, type Resolved } from './model.ts';
import { lastSeq, readPending } from './history.ts';
import { seqString } from './file.ts';
import { manifestText, PREVIEW_DIR, writeDir, type Workspace } from './workspace.ts';
import { miFinding } from './rules.ts';
import { opDef } from './ops/index.ts';
import { idPathToPointer } from './ops/lowlevel.ts';
import { ctxOf, stateValue } from './model.ts';

export interface EndpointItem {
  key: string;
  status: 'changed' | 'added' | 'removed';
  class?: ChangeClass | 'unknown';
  changes: { path: string; action: string; class: ChangeClass }[];
  /** change IDs that touched a file this endpoint resolves through */
  causes: string[];
  deprecated?: boolean;
  supersedes?: string;
  supersededBy?: string;
}

export interface FieldDiff { field: string; change: 'added' | 'removed' | 'tightened' | 'loosened' | 'changed' | 'annotation'; keywords?: string[]; before?: unknown; after?: unknown }
export interface EntityItem {
  entity: string;
  status: 'changed' | 'added' | 'removed';
  fields: FieldDiff[];
  views: { view: string; status: 'changed' | 'added' | 'removed'; required?: { added: string[]; removed: string[] }; excluded?: { added: string[]; removed: string[] } }[];
  relations: { field: string; before?: string; after?: string }[];
  examples: { record: string; status: 'changed' | 'added' | 'removed' }[];
  endpoints: string[];
  causes: string[];
}

export interface ChangeItem { id: string; op: string; lowLevel: boolean; files: string[]; reach: string[]; elements?: { file: string; pointer: string; before?: unknown; after?: unknown }[]; intents?: unknown[] }

export interface ChangeReport {
  schema: 'aspec-migrate-preview/1';
  migration: string;
  ticket: string;
  title: string;
  base: string;
  seq: string;
  summary: { endpointsChanged: number; endpointsAdded: number; endpointsRemoved: number; breaking: number; entitiesChanged: number; changes: number; lowLevel: number };
  changes: ChangeItem[];
  endpoints: EndpointItem[];
  entities: EntityItem[];
  derived: { stamped: string[]; endpoints: string[] };
  er: { before: string; after: string };
  failures: { change: string; message: string }[];
}

export interface Preview {
  path: string;
  migration: Migration;
  base: TreeState;
  result: MaterializeResult;
  report: ChangeReport;
  /** digest of the per-endpoint and per-entity changes (approval kept when unchanged, §7.5) */
  reportDigest: string;
  resultDigest: string;
  bundles?: { render: string; generator: string };
  timings: Record<string, number>;
}

const UPPER = new Set(['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties']);
const LOWER = new Set(['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties']);
const ANNOT = new Set(['description', 'title', 'example', 'examples', 'deprecated', '$comment']);

function fieldDiff(field: string, b: unknown, a: unknown): FieldDiff | undefined {
  if (canonicalJson(b) === canonicalJson(a)) return undefined;
  if (b === undefined) return { field, change: 'added', after: a };
  if (a === undefined) return { field, change: 'removed', before: b };
  if (!isPlainObject(b) || !isPlainObject(a)) return { field, change: 'changed', before: b, after: a };
  const kws = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => canonicalJson(b[k]) !== canonicalJson(a[k])).sort(codePointCompare);
  let tight = 0, loose = 0, other = 0;
  for (const k of kws) {
    const x = b[k], y = a[k];
    if (ANNOT.has(k) || k.startsWith('x-')) continue;
    if (UPPER.has(k) && typeof x === 'number' && typeof y === 'number') { if (y < x) tight++; else loose++; continue; }
    if (LOWER.has(k) && typeof x === 'number' && typeof y === 'number') { if (y > x) tight++; else loose++; continue; }
    if (UPPER.has(k) || LOWER.has(k) || k === 'pattern') { if (x === undefined) tight++; else if (y === undefined) loose++; else other++; continue; }
    if (k === 'enum' && Array.isArray(x) && Array.isArray(y)) { const sx = new Set(x.map((v) => canonicalJson(v))); const sy = new Set(y.map((v) => canonicalJson(v))); if ([...sy].every((v) => sx.has(v))) tight++; else if ([...sx].every((v) => sy.has(v))) loose++; else other++; continue; }
    other++;
  }
  const change: FieldDiff['change'] = other ? 'changed' : tight && !loose ? 'tightened' : loose && !tight ? 'loosened' : tight && loose ? 'changed' : 'annotation';
  return { field, change, keywords: kws, before: b, after: a };
}

function props(v: unknown): Record<string, unknown> {
  return isPlainObject(v) && isPlainObject(v.properties) ? v.properties as Record<string, unknown> : {};
}

function viewParts(v: unknown): { required: string[]; excluded: string[] } {
  const o = isPlainObject(v) && Array.isArray(v.allOf) && isPlainObject(v.allOf[1]) ? v.allOf[1] : {};
  const p = isPlainObject(o.properties) ? o.properties : {};
  return { required: Array.isArray(o.required) ? (o.required as string[]) : [], excluded: Object.keys(p).filter((k) => p[k] === false) };
}

const setDiff = (a: string[], b: string[]) => ({ added: b.filter((x) => !a.includes(x)).sort(codePointCompare), removed: a.filter((x) => !b.includes(x)).sort(codePointCompare) });

/** ER diagram (mermaid) of the entities and their relations. */
export function erDiagram(s: TreeState): string {
  const lines = ['erDiagram'];
  const ents = [...entitiesOf(s).values()].sort((a, b) => codePointCompare(a.name, b.name));
  for (const e of ents) {
    const p = props(s.files.get(e.file)?.value);
    lines.push(`  ${e.name} {`);
    for (const [k, v] of Object.entries(p)) {
      const t = isPlainObject(v) ? (typeof v.type === 'string' ? v.type : typeof v.$ref === 'string' ? 'ref' : 'any') : 'any';
      lines.push(`    ${t} ${k}${isPlainObject(v) && v['x-aspec-relation'] ? ' FK' : ''}`);
    }
    lines.push('  }');
  }
  for (const e of ents) for (const [k, v] of Object.entries(props(s.files.get(e.file)?.value))) if (isPlainObject(v) && typeof v['x-aspec-relation'] === 'string') lines.push(`  ${e.name} }o--|| ${v['x-aspec-relation']} : ${k}`);
  return lines.join('\n');
}

/** Model diff per entity (§8.2). */
export function modelDiff(base: TreeState, result: TreeState, changes: NormChange[], resolvedAfter: Map<string, Resolved>, resolvedBefore: Map<string, Resolved>): EntityItem[] {
  const out: EntityItem[] = [];
  const eb = entitiesOf(base), ea = entitiesOf(result);
  const names = [...new Set([...eb.keys(), ...ea.keys()])].sort(codePointCompare);
  const byFile = new Map<string, Set<string>>();
  for (const c of changes) for (const p of c.prims) { const s = byFile.get(p.file) ?? new Set(); s.add(c.id); byFile.set(p.file, s); }
  for (const name of names) {
    const b = eb.get(name), a = ea.get(name);
    const dirB = b?.dir, dirA = a?.dir;
    const filesOf = (s: TreeState, dir?: string) => (dir ? [...s.files.keys()].filter((f) => f.startsWith(dir + '/')) : []);
    const fb = filesOf(base, dirB), fa = filesOf(result, dirA);
    const changedFiles = [...new Set([...fb, ...fa])].filter((f) => canonicalJson(stripDerived(base.files.get(f)?.value ?? null)) !== canonicalJson(stripDerived(result.files.get(f)?.value ?? null)));
    if (b && a && !changedFiles.length) continue;
    const item: EntityItem = { entity: name, status: !b ? 'added' : !a ? 'removed' : 'changed', fields: [], views: [], relations: [], examples: [], endpoints: [], causes: [] };
    const pb = props(b ? base.files.get(b.file)?.value : undefined), pa = props(a ? result.files.get(a.file)?.value : undefined);
    for (const k of [...new Set([...Object.keys(pb), ...Object.keys(pa)])].sort(codePointCompare)) {
      const d = fieldDiff(k, pb[k], pa[k]);
      if (d) item.fields.push(d);
      const rb = isPlainObject(pb[k]) ? pb[k]['x-aspec-relation'] as string | undefined : undefined;
      const ra = isPlainObject(pa[k]) ? pa[k]['x-aspec-relation'] as string | undefined : undefined;
      if (rb !== ra) item.relations.push({ field: k, ...(rb ? { before: rb } : {}), ...(ra ? { after: ra } : {}) });
    }
    const viewsB = new Map(fb.filter((f) => base.files.get(f)!.kind === 'entity-view').map((f) => [viewRefOf(f)!.split('/').slice(1).join('/'), f]));
    const viewsA = new Map(fa.filter((f) => result.files.get(f)!.kind === 'entity-view').map((f) => [viewRefOf(f)!.split('/').slice(1).join('/'), f]));
    for (const v of [...new Set([...viewsB.keys(), ...viewsA.keys()])].sort(codePointCompare)) {
      const x = viewsB.get(v), y = viewsA.get(v);
      const vx = x ? base.files.get(x)!.value : undefined, vy = y ? result.files.get(y)!.value : undefined;
      if (canonicalJson(stripDerived(vx ?? null)) === canonicalJson(stripDerived(vy ?? null)) && x && y) continue;
      const px = viewParts(vx), py = viewParts(vy);
      item.views.push({ view: `${name}/${v}`, status: !x ? 'added' : !y ? 'removed' : 'changed', required: setDiff(px.required, py.required), excluded: setDiff(px.excluded, py.excluded) });
    }
    const exB = fb.find((f) => base.files.get(f)!.kind === 'entity-examples'), exA = fa.find((f) => result.files.get(f)!.kind === 'entity-examples');
    const rb = isPlainObject(exB ? base.files.get(exB)!.value : undefined) ? base.files.get(exB!)!.value as Record<string, unknown> : {};
    const ra = isPlainObject(exA ? result.files.get(exA)!.value : undefined) ? result.files.get(exA!)!.value as Record<string, unknown> : {};
    for (const r of [...new Set([...Object.keys(rb), ...Object.keys(ra)])].sort(codePointCompare)) {
      if (canonicalJson(rb[r] ?? null) === canonicalJson(ra[r] ?? null)) continue;
      item.examples.push({ record: r, status: !(r in rb) ? 'added' : !(r in ra) ? 'removed' : 'changed' });
    }
    const files = new Set(changedFiles);
    item.endpoints = [...new Set([...resolvedAfter.values(), ...resolvedBefore.values()].filter((r) => [...r.closure].some((f) => files.has(f))).map((r) => r.key))].sort(codePointCompare);
    item.causes = [...new Set(changedFiles.flatMap((f) => [...(byFile.get(f) ?? [])]))].sort(codePointCompare);
    out.push(item);
  }
  return out;
}

async function classifyEndpoints(base: TreeState, result: TreeState, manifest: string): Promise<{ byOp: Map<string, ClassChange[]>; bundles: { render: string; generator: string } | undefined; ok: boolean }> {
  const [tb, ta] = await Promise.all([treeOfState(base, manifest), treeOfState(result, manifest)]);
  const [rb, ra] = await Promise.all([bundleTree(tb, { allof: 'merge', skipCheck: true }), bundleTree(ta, { allof: 'merge', skipCheck: true })]);
  if (!rb.doc || !ra.doc) return { byOp: new Map(), bundles: undefined, ok: false };
  const gen = await bundleTree(ta, { allof: 'keep', skipCheck: true });
  const byOp = new Map<string, ClassChange[]>();
  for (const c of classifyChanges(buildModel(rb.doc), buildModel(ra.doc))) {
    if (!c.operation) continue;
    const l = byOp.get(c.operation) ?? [];
    l.push(c);
    byOp.set(c.operation, l);
  }
  return { byOp, bundles: { render: ra.text, generator: gen.text }, ok: true };
}

/** Build the change report of a materialized migration. */
export async function changeReport(m: Migration, base: TreeState, r: MaterializeResult, seq: string, manifest: string, opts: { classify?: boolean } = {}): Promise<{ report: ChangeReport; bundles?: { render: string; generator: string } }> {
  const rb = resolvedEndpointsOf(base);
  const ra = r.derived.resolved;
  const cls = opts.classify === false ? undefined : await classifyEndpoints(base, r.state, manifest);
  const byFile = new Map<string, Set<string>>();
  for (const c of r.changes) for (const p of c.prims) { const s = byFile.get(p.file) ?? new Set(); s.add(c.id); byFile.set(p.file, s); }
  const causesOf = (closure: Set<string>) => [...new Set([...closure].flatMap((f) => [...(byFile.get(f) ?? [])]))].sort(codePointCompare);
  const endpoints: EndpointItem[] = [];
  for (const k of [...new Set([...rb.keys(), ...ra.keys()])].sort(codePointCompare)) {
    const b = rb.get(k), a = ra.get(k);
    if (b && a && b.digest === a.digest) continue;
    const ops = cls?.byOp.get(normalizeRoute(k)) ?? [];
    const v = a ? r.state.files.get(a.file)?.value as Record<string, unknown> : undefined;
    const item: EndpointItem = {
      key: k, status: !b ? 'added' : !a ? 'removed' : 'changed',
      changes: ops.map((c) => ({ path: c.identityPath, action: c.action, class: c.class })),
      causes: causesOf(new Set([...(b?.closure ?? []), ...(a?.closure ?? [])])),
    };
    const w = worstClass(ops.map((c) => c.class));
    item.class = !b ? 'non-breaking' : !a ? 'breaking' : w ?? (cls ? 'annotation' : 'unknown');
    if (v?.deprecated === true) item.deprecated = true;
    if (typeof v?.['x-aspec-supersedes'] === 'string') item.supersedes = v['x-aspec-supersedes'] as string;
    if (typeof v?.['x-aspec-superseded-by'] === 'string') item.supersededBy = v['x-aspec-superseded-by'] as string;
    endpoints.push(item);
  }
  const changes: ChangeItem[] = r.changes.map((c) => {
    const files = [...new Set(c.prims.map((p) => p.file))].sort(codePointCompare);
    const reach = [...new Set([...ra.values(), ...rb.values()].filter((x) => files.some((f) => x.closure.has(f))).map((x) => x.key))].sort(codePointCompare);
    const low = !!opDef(c.op)?.lowLevel;
    const item: ChangeItem = { id: c.id, op: c.op, lowLevel: low, files, reach };
    if (low) item.elements = c.prims.map((p) => ({ file: p.file, pointer: idPathToPointer(base.files.get(p.file)?.value ?? r.state.files.get(p.file)?.value, ctxOf(r.state, p.file), p.path), ...(p.before !== undefined ? { before: p.before } : {}), ...(p.after !== undefined ? { after: p.after } : {}) }));
    if (c.intents?.length) item.intents = c.intents.filter((i) => i.kind !== 'move-file');
    return item;
  });
  const entities = modelDiff(base, r.state, r.changes, ra, rb);
  const report: ChangeReport = {
    schema: 'aspec-migrate-preview/1', migration: m.migration, ticket: m.ticket, title: m.title, base: m.base, seq,
    summary: {
      endpointsChanged: endpoints.filter((e) => e.status === 'changed').length, endpointsAdded: endpoints.filter((e) => e.status === 'added').length, endpointsRemoved: endpoints.filter((e) => e.status === 'removed').length,
      breaking: endpoints.filter((e) => e.class === 'breaking').length, entitiesChanged: entities.length, changes: changes.length, lowLevel: changes.filter((c) => c.lowLevel).length,
    },
    changes, endpoints, entities,
    derived: { stamped: r.derived.stamped, endpoints: r.derived.endpoints },
    er: { before: erDiagram(base), after: erDiagram(r.state) },
    failures: r.failures.map((f) => ({ change: f.change, message: f.message })),
  };
  return { report, ...(cls?.bundles ? { bundles: cls.bundles } : {}) };
}

/** Digest of what reviewers approve: per-endpoint and per-entity changes (not stamps, not sequence numbers). */
export function reportDigest(r: ChangeReport): string {
  return sha256(canonicalJson({ endpoints: r.endpoints.map((e) => ({ ...e, causes: undefined })), entities: r.entities.map((e) => ({ ...e, causes: undefined })) }));
}

/**
 * Generate the preview of a pending migration on a base state (default: the materialized tree, which on an aligned
 * branch is `main`'s tree).
 */
export async function buildPreview(ws: Workspace, opts: { path?: string; base?: TreeState; seq?: string; classify?: boolean; bundles?: boolean } = {}): Promise<Preview> {
  const t: Record<string, number> = {};
  let t0 = performance.now();
  const p = readPending(ws, opts.path);
  if (!p) throw new Error('no pending migration');
  const { loadState } = await import('./workspace.ts');
  const base = opts.base ?? await loadState(ws);
  t.load = performance.now() - t0; t0 = performance.now();
  const seq = opts.seq ?? seqString(Number(lastSeq(ws)) + 1);
  const result = await materialize(base, p.migration, stampLabel(seq, p.migration.ticket));
  t.materialize = performance.now() - t0; t0 = performance.now();
  const manifest = manifestText(ws);
  const { report, bundles } = await changeReport(p.migration, base, result, seq, manifest, { classify: opts.classify !== false });
  t.report = performance.now() - t0;
  const { treeDigest } = await import('./workspace.ts');
  return { path: p.path, migration: p.migration, base, result, report, reportDigest: reportDigest(report), resultDigest: treeDigest(result.state), ...(opts.bundles !== false && bundles ? { bundles } : {}), timings: t };
}

// ---------------------------------------------------------------------------------------------------------------
// renderers

const fence = (s: string) => '```' + s + '```';

export function renderMarkdown(r: ChangeReport, opts: { maxChars?: number } = {}): string {
  const L: string[] = [];
  L.push(`## ${r.ticket}: ${r.title}`, '');
  L.push(`Migration \`${r.migration}\` on base \`${r.base}\` (applies as \`${r.seq}\`). ${r.summary.changes} changes, ${r.summary.endpointsChanged} endpoints changed, ${r.summary.endpointsAdded} added, ${r.summary.endpointsRemoved} removed, ${r.summary.breaking} breaking, ${r.summary.entitiesChanged} entities changed.`, '');
  if (r.failures.length) { L.push('### Failures', ''); for (const f of r.failures) L.push(`- \`${f.change}\`: ${f.message}`); L.push(''); }
  const breaking = r.endpoints.filter((e) => e.class === 'breaking');
  const newVersions = r.endpoints.filter((e) => e.supersedes);
  if (breaking.length || newVersions.length) {
    L.push('### Breaking changes and new versions', '');
    for (const e of newVersions) L.push(`- new \`${e.key}\` supersedes \`${e.supersedes}\``);
    for (const e of breaking) L.push(`- **breaking** \`${e.key}\` (changes ${e.causes.map((c) => `\`${c}\``).join(', ')})`);
    L.push('');
  }
  L.push('### Endpoints', '', '| Endpoint | Status | Class | Changes | Caused by |', '| --- | --- | --- | --- | --- |');
  for (const e of r.endpoints) L.push(`| \`${e.key}\` | ${e.status}${e.deprecated ? ', deprecated' : ''} | ${e.class ?? ''} | ${e.changes.slice(0, 6).map((c) => `${c.action} \`${c.path.split('/').slice(-2).join('/')}\` (${c.class})`).join('<br>')}${e.changes.length > 6 ? `<br>… ${e.changes.length - 6} more` : ''} | ${e.causes.map((c) => `\`${c}\``).join(' ')} |`);
  L.push('');
  if (r.entities.length) {
    L.push('### Model', '');
    for (const e of r.entities) {
      L.push(`#### ${e.entity} (${e.status})`, '');
      for (const f of e.fields) L.push(`- field \`${f.field}\` ${f.change}${f.keywords?.length ? ` (${f.keywords.join(', ')})` : ''}`);
      for (const v of e.views) L.push(`- view \`${v.view}\` ${v.status}${v.required && (v.required.added.length || v.required.removed.length) ? `; required +[${v.required.added.join(', ')}] -[${v.required.removed.join(', ')}]` : ''}${v.excluded && (v.excluded.added.length || v.excluded.removed.length) ? `; excluded +[${v.excluded.added.join(', ')}] -[${v.excluded.removed.join(', ')}]` : ''}`);
      for (const x of e.relations) L.push(`- relation \`${x.field}\` ${x.before ?? '∅'} → ${x.after ?? '∅'}`);
      for (const x of e.examples) L.push(`- example \`${x.record}\` ${x.status}`);
      L.push(`- reaches ${e.endpoints.length} endpoint(s); caused by ${e.causes.map((c) => `\`${c}\``).join(', ')}`, '');
    }
  }
  L.push('### Changes', '', '| ID | Operation | Files | Reach |', '| --- | --- | --- | --- |');
  for (const c of r.changes) L.push(`| \`${c.id}\` | ${c.op}${c.lowLevel ? ' (low-level)' : ''} | ${c.files.length} | ${c.reach.length} endpoint(s) |`);
  L.push('');
  const low = r.changes.filter((c) => c.elements?.length);
  if (low.length) {
    L.push('<details><summary>Low-level changes as before/after</summary>', '');
    for (const c of low) for (const el of c.elements!) L.push(`- \`${c.id}\` \`${el.file}${el.pointer}\`: ${fence(JSON.stringify(el.before ?? null))} → ${fence(JSON.stringify(el.after ?? null))}`);
    L.push('', '</details>', '');
  }
  if (r.entities.length) L.push('<details><summary>ER diagram after</summary>', '', '```mermaid', r.er.after, '```', '', '</details>', '');
  L.push(`Derived: ${r.derived.stamped.length} revision stamps, ${r.derived.endpoints.length} endpoints with a changed resolved body.`);
  let text = L.join('\n') + '\n';
  const max = opts.maxChars ?? 60_000;
  if (text.length > max) text = text.slice(0, max - 80) + '\n\n… truncated; the full report is in the preview artifact.\n';
  return text;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function renderHtml(r: ChangeReport): string {
  const rows = r.endpoints.map((e) => `<tr id="ep-${esc(e.key.replace(/[^A-Za-z0-9]+/g, '-'))}"><td><code>${esc(e.key)}</code></td><td>${e.status}</td><td>${e.class ?? ''}</td><td>${e.causes.map((c) => `<a href="#change-${esc(c)}">${esc(c)}</a>`).join(' ')}</td></tr>`).join('\n');
  const ch = r.changes.map((c) => `<tr id="change-${esc(c.id)}"><td>${esc(c.id)}</td><td>${esc(c.op)}</td><td>${c.reach.length}</td></tr>`).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.ticket)} preview</title></head><body><h1>${esc(r.ticket)}: ${esc(r.title)}</h1><h2>Endpoints</h2><table>${rows}</table><h2>Changes</h2><table>${ch}</table><pre class="mermaid">${esc(r.er.after)}</pre></body></html>\n`;
}

export function renderJson(r: ChangeReport): string { return JSON.stringify(r, null, 2) + '\n'; }

// ---------------------------------------------------------------------------------------------------------------
// the preview directory

const DIGEST_FILE = '.preview.json';

/** MI-018: preview files edited by hand since the preview was generated. */
export function editedPreviewFiles(dir: string): string[] {
  const f = join(dir, DIGEST_FILE);
  if (!fs.existsSync(f)) return [];
  const rec = JSON.parse(fs.readFileSync(f, 'utf8')) as { files: Record<string, string> };
  const out: string[] = [];
  for (const [p, h] of Object.entries(rec.files)) {
    const abs = join(dir, p);
    const cur = fs.existsSync(abs) ? sha256(fs.readFileSync(abs)) : 'missing';
    if (cur !== h) out.push(p);
  }
  return out.sort(codePointCompare);
}

/** Write `.aspec/preview/` (tree read-only, reports, bundles, digest). Returns MI-018 findings for edits it overwrote. */
export function writePreview(root: string, pv: Preview, opts: { out?: string; manifest: string } ): { dir: string; findings: Finding[]; files: number } {
  const dir = opts.out ?? join(root, PREVIEW_DIR);
  const findings = editedPreviewFiles(dir).map((p) => miFinding('MI-018', `${PREVIEW_DIR}/${p}`, undefined, { file: p }));
  if (fs.existsSync(dir)) {
    const chmodAll = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) chmodAll(p); else fs.chmodSync(p, 0o644); } };
    chmodAll(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const tree = stateToFiles(pv.result.state, opts.manifest);
  writeDir(dir, tree);
  const extra: Record<string, string> = {
    '_report/report.md': renderMarkdown(pv.report), '_report/report.json': renderJson(pv.report), '_report/report.html': renderHtml(pv.report),
    '_report/model.md': ['# Model before', '', '```mermaid', pv.report.er.before, '```', '', '# Model after', '', '```mermaid', pv.report.er.after, '```', ''].join('\n'),
    ...(pv.bundles ? { '_report/bundle.render.yaml': pv.bundles.render, '_report/bundle.generator.yaml': pv.bundles.generator } : {}),
  };
  writeDir(dir, extra);
  const digests: Record<string, string> = {};
  for (const [p, t] of Object.entries(tree)) { digests[p] = sha256(t); fs.chmodSync(join(dir, p), 0o444); }
  fs.writeFileSync(join(dir, DIGEST_FILE), JSON.stringify({ migration: pv.migration.migration, result: pv.resultDigest, files: digests }, null, 2) + '\n');
  return { dir, findings, files: Object.keys(tree).length };
}

/** `aspec preview --watch`: regenerate on every save of a pending migration. Returns a stop function. */
export function watchPreview(ws: Workspace & { dir: string }, onUpdate: (pv: Preview | Error, ms: number) => void, opts: { debounceMs?: number } = {}): () => void {
  const pdir = join(ws.dir, 'migrations', 'pending');
  fs.mkdirSync(pdir, { recursive: true });
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    const t0 = performance.now();
    try {
      const pv = await buildPreview(ws, { bundles: false, classify: false });
      writePreview(ws.dir, pv, { manifest: manifestText(ws) });
      onUpdate(pv, performance.now() - t0);
    } catch (e) { onUpdate(e as Error, performance.now() - t0); }
    running = false;
    if (again) { again = false; void run(); }
  };
  const w = fs.watch(pdir, () => { if (timer) clearTimeout(timer); timer = setTimeout(() => void run(), opts.debounceMs ?? 20); });
  return () => { if (timer) clearTimeout(timer); w.close(); };
}

/** `aspec migrate show <element>`: an element as it is in the preview (entity, view, endpoint route or file[#path]). */
export function showElement(s: TreeState, element: string): unknown {
  const ents = entitiesOf(s);
  if (ents.has(element)) return s.files.get(ents.get(element)!.file)?.value;
  const dot = /^([A-Za-z0-9]+)\.([A-Za-z0-9_]+)$/.exec(element);
  if (dot && ents.has(dot[1]!)) return props(s.files.get(ents.get(dot[1]!)!.file)?.value)[dot[2]!];
  if (element.includes('/') && !element.includes(' ') && !element.endsWith('.yaml') && !element.includes('#')) {
    const vf = [...s.files.keys()].find((f) => viewRefOf(f) === element);
    if (vf) return s.files.get(vf)?.value;
  }
  const ep = resolvedEndpointsOf(s).get(normalizeRouteKey(element));
  if (ep) return s.files.get(ep.file)?.value;
  const [file, path] = element.split('#');
  return stateValue(s, file!, path ?? '');
}

function normalizeRouteKey(r: string): string { const i = r.indexOf(' '); return i < 0 ? r : `${r.slice(0, i).toUpperCase()} ${r.slice(i + 1)}`; }

export { classifyModel };

/** `--with-codegen`: generated TypeScript type shapes of base and result (track N's generator on the generator bundle). */
export async function codegenDiff(base: TreeState, result: TreeState, manifest: string): Promise<{ added: string[]; removed: string[]; changed: string[]; types: number }> {
  const { generateTs } = await import('../codegen/ts.ts');
  const gen = async (s: TreeState) => {
    const r = await bundleTree(await treeOfState(s, manifest), { allof: 'keep', skipCheck: true });
    return r.doc ? generateTs(r.doc).shapes : new Map();
  };
  const [a, b] = await Promise.all([gen(base), gen(result)]);
  const added = [...b.keys()].filter((k) => !a.has(k)).sort(codePointCompare);
  const removed = [...a.keys()].filter((k) => !b.has(k)).sort(codePointCompare);
  const changed = [...b.keys()].filter((k) => a.has(k) && canonicalJson(a.get(k)) !== canonicalJson(b.get(k))).sort(codePointCompare);
  return { added, removed, changed, types: b.size };
}

/** `--with-codegen` for Java: generated class files of base and result (track N's generator). */
export async function javaDiff(base: TreeState, result: TreeState, manifest: string): Promise<{ added: string[]; removed: string[]; changed: string[]; files: number }> {
  const { generateJava } = await import('../codegen/java.ts');
  const gen = async (s: TreeState) => {
    const r = await bundleTree(await treeOfState(s, manifest), { allof: 'keep', skipCheck: true });
    return r.doc ? generateJava(r.doc).files : {};
  };
  const [a, b] = await Promise.all([gen(base), gen(result)]);
  const added = Object.keys(b).filter((k) => !(k in a)).sort(codePointCompare);
  const removed = Object.keys(a).filter((k) => !(k in b)).sort(codePointCompare);
  const changed = Object.keys(b).filter((k) => k in a && a[k] !== b[k]).sort(codePointCompare);
  return { added, removed, changed, files: Object.keys(b).length };
}

/** `aspec mock --preview`: track N's stateful mock on the preview result (render bundle, seeded from the result's records). */
export async function previewMock(result: TreeState, manifest: string): Promise<import('../mock/server.ts').Mock> {
  const { createMock } = await import('../mock/server.ts');
  const tree = await treeOfState(result, manifest);
  const r = await bundleTree(tree, { allof: 'merge', skipCheck: true });
  if (!r.doc) throw new Error('the preview does not bundle');
  return createMock(r.doc, { tree });
}
