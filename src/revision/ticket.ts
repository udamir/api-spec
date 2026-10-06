/**
 * Applying a ticket to a version-keyed tree (Datamodel-migrations design §5, §6): the ticket's operations change the
 * plain-form state (the migrations catalogue of `src/migrate`), then the version cascade runs: every changed model file
 * gets its next version (major for a breaking change, revision otherwise) and an entry in its `migrations` section,
 * every reference to a file whose version moved is rewritten to the new version, which changes the referring file in
 * turn, up to the endpoints, whose `x-aspec-version` moves and whose changes go into the ticket file.
 */
import { canonicalJson, clone, codePointCompare } from '../util/canon.ts';
import type { Prim, TreeState } from '../change/state.ts';
import { canonicalState } from '../migrate/workspace.ts';
import { materialize, newBlockingFindings } from '../migrate/apply.ts';
import { changeReport } from '../migrate/preview.ts';
import { endpointFor, entitiesOf, refsOf, relRef, resolveRef, resolvedEndpointsOf, viewFileFor } from '../migrate/model.ts';
import type { Change, Migration, NormChange } from '../migrate/types.ts';
import type { Finding } from '../report/types.ts';
import { BASE_VERSION, HISTORY_KEY, VERSIONED_KINDS, nextVersion, type History, type HistoryEntry } from './format.ts';
import type { RevTree } from './tree.ts';

export interface Ticket { tag: string; title: string; changes: Change[] }

export interface Bump { file: string; from?: string; to: string; major: boolean; kind: 'model' | 'endpoint' }

export interface TicketResult {
  tree: RevTree;
  /** `migrations/<tag>.yaml` content */
  ticketFile: Record<string, unknown>;
  bumps: Bump[];
  /** plain files changed besides model files and endpoints (payloads, root index) */
  otherFiles: string[];
}

export class TicketError extends Error {
  constructor(message: string, readonly findings: Finding[] = []) { super(message); }
}

/** Model and shared operations whose change is breaking in some position (design §3.1). */
const MAJOR_MODEL_OPS = new Set(['removeField', 'renameField', 'changeField', 'tightenField', 'loosenField', 'removeRelation', 'addEnumValue', 'removeEnumValue', 'changeType', 'changeErrorModel']);

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** The file a change is about (its own entry records the operation; other files record its effects). */
function primaryFile(c: NormChange, before: TreeState, after: TreeState): string | undefined {
  const a = c.args;
  const created = c.prims.find((p) => p.path === '' && p.op === 'add' && after.files.get(p.file)?.kind === 'operation')?.file;
  switch (c.op) {
    case 'renameEntity': return entitiesOf(after).get(str(a.to) ?? '')?.file;
    case 'renameView': { const v = str(a.view) ?? ''; return viewFileFor(after, `${v.slice(0, v.indexOf('/'))}/${str(a.to)}`); }
    case 'extractView': case 'createView': return viewFileFor(after, str(a.view) ?? '');
    case 'createEndpoint': return endpointFor(after, str(a.route) ?? '')?.file;
    case 'versionEndpoint': return created;
    case 'moveEndpoint': return endpointFor(after, str(a.to) ?? '')?.file;
    case 'addEnumValue': case 'removeEnumValue': return `shared/enums/${str(a.enum)}.yaml`;
    case 'changeType': return `shared/types/${str(a.type)}.yaml`;
    case 'changeErrorModel': return `shared/errors/${str(a.error)}.yaml`;
    case 'jsonPatch': case 'mergePatch': return str(a.file);
    default: break;
  }
  if (typeof a.entity === 'string') return entitiesOf(after).get(a.entity)?.file ?? entitiesOf(before).get(a.entity)?.file;
  if (typeof a.view === 'string') return viewFileFor(after, a.view) ?? viewFileFor(before, a.view);
  if (typeof a.endpoint === 'string') return endpointFor(before, a.endpoint)?.file ?? endpointFor(after, a.endpoint)?.file;
  return c.prims[0]?.file;
}

/** The operation's arguments without the one that names the file it is recorded in. */
function scoped(c: NormChange, kind: string | undefined): Record<string, unknown> {
  // the source of a copied or moved endpoint is not the file the entry is in: keep it, as `from`
  if (c.op === 'versionEndpoint' || c.op === 'moveEndpoint') {
    const { endpoint, ...rest } = clone(c.args);
    return { from: endpoint, ...rest };
  }
  const drop = kind === 'entity' || kind === 'entity-examples' ? 'entity' : kind === 'entity-view' ? 'view' : kind === 'operation' ? 'endpoint' : c.op === 'jsonPatch' || c.op === 'mergePatch' ? 'file' : undefined;
  return Object.fromEntries(Object.entries(clone(c.args)).filter(([k]) => k !== drop));
}

/** How one primitive effect of a change on a secondary file is recorded. */
function effectEntry(c: NormChange, p: Prim): unknown {
  if (p.path === '' && p.op === 'add') return { created: c.op };
  if (p.path === '' && p.op === 'remove') return { removed: c.op };
  const m = /(?:^|\/)properties\/([^/[\]]+)$/.exec(p.path);
  if (m && p.op === 'add' && p.after === false) return { excludeField: { field: m[1] } };
  if (m && p.op === 'remove' && p.before === false) return { exposeField: { field: m[1] } };
  if (/(?:^|\/)\$ref$/.test(p.path) && p.op === 'replace') return { setRef: { from: p.before, to: p.after } };
  if (p.file === 'openapi.yaml' && /^paths[/[]/.test(p.path)) return { updateRootIndex: { op: p.op, path: p.path } };
  if (p.path === 'deprecated' && p.op !== 'remove') return p.after === true ? { deprecateEndpoint: {} } : { jsonPatch: { op: p.op, path: p.path, value: p.after } };
  if (p.path === 'x-aspec-superseded-by' && p.op !== 'remove') return { supersededBy: p.after };
  if (p.path === 'x-aspec-supersedes' && p.op !== 'remove') return { supersedes: p.after };
  return { jsonPatch: { op: p.op, path: p.path, ...(p.op !== 'remove' ? { value: p.after } : {}) } };
}

const changedValue = (b: unknown, a: unknown) => canonicalJson(b) !== canonicalJson(a);

export async function applyTicket(rt: RevTree, t: Ticket): Promise<TicketResult> {
  const before = rt.state;
  const m: Migration = { migration: t.tag, ticket: t.tag, title: t.title, base: '', changes: t.changes };
  const r = await materialize(before, m, t.tag, { stamps: false });
  if (!r.ok) throw new TicketError(`${t.tag}: ${r.failures.map((f) => `${f.change}: ${f.message}`).join('; ')}`);
  const after = canonicalState(r.state);
  const blocking = await newBlockingFindings(before, after, rt.manifestText);
  if (blocking.length) throw new TicketError(`${t.tag}: the result fails check (${[...new Set(blocking.map((f) => f.rule))].join(', ')})`, blocking);
  const { report } = await changeReport(m, before, { ...r, state: after }, 'next', rt.manifestText);
  const breakingEndpoints = new Set(report.endpoints.filter((e) => e.class === 'breaking').map((e) => e.key));
  const resolvedAfter = resolvedEndpointsOf(after);

  const kindAfter = (f: string) => after.files.get(f)?.kind;
  const primaries = new Map<string, string | undefined>(r.changes.map((c) => [c.id, primaryFile(c, before, after)]));

  // renames carry a model file's version and history to its new path
  const carriedFrom = new Map<string, string>();
  for (const c of r.changes) {
    if (c.op !== 'renameView') continue;
    const oldF = viewFileFor(before, str(c.args.view) ?? '');
    const newF = primaries.get(c.id);
    if (oldF && newF && rt.versions.has(oldF)) carriedFrom.set(newF, oldF);
  }
  const oldVersionOf = (f: string) => rt.versions.get(carriedFrom.get(f) ?? f);
  const oldPathOf = (f: string) => carriedFrom.get(f) ?? f;

  // content changes of the ticket
  const allFiles = [...new Set([...before.files.keys(), ...after.files.keys()])].sort(codePointCompare);
  const contentChanged = new Set(allFiles.filter((f) => after.files.has(f) && (!before.files.has(f) || changedValue(before.files.get(f)!.value, after.files.get(f)!.value))));
  const removed = allFiles.filter((f) => before.files.has(f) && !after.files.has(f) && ![...carriedFrom.values()].includes(f));

  const isMajor = (f: string): boolean => {
    const k = kindAfter(f);
    if (k === 'operation') return [...resolvedAfter.values()].some((e) => e.file === f && breakingEndpoints.has(e.key));
    if (k === 'entity-view') return [...resolvedAfter.values()].some((e) => e.closure.has(f) && breakingEndpoints.has(e.key));
    return r.changes.some((c) => primaries.get(c.id) === f && MAJOR_MODEL_OPS.has(c.op));
  };

  const versions = new Map(rt.versions);
  const histories = new Map([...rt.histories].map(([k, v]) => [k, clone(v)] as const));
  const endpointVersions = new Map(rt.endpointVersions);
  for (const [n, o] of carriedFrom) { versions.delete(o); histories.set(n, histories.get(o) ?? {}); histories.delete(o); }
  for (const f of removed) { versions.delete(f); histories.delete(f); endpointVersions.delete(f); }

  const bumps = new Map<string, Bump>();
  const bump = (f: string): boolean => {
    if (bumps.has(f)) return false;
    const k = kindAfter(f);
    if (!k) return false;
    if (VERSIONED_KINDS.has(k)) {
      const old = oldVersionOf(f);
      const major = old ? isMajor(f) : false;
      const to = old ? nextVersion(old, major) : BASE_VERSION;
      versions.set(f, to);
      bumps.set(f, { file: f, ...(old ? { from: old } : {}), to, major, kind: 'model' });
      return true;
    }
    if (k === 'operation') {
      const old = rt.endpointVersions.get(f);
      const major = old ? isMajor(f) : false;
      const to = old ? nextVersion(old, major) : BASE_VERSION;
      endpointVersions.set(f, to);
      bumps.set(f, { file: f, ...(old ? { from: old } : {}), to, major, kind: 'endpoint' });
      return true;
    }
    return false;
  };
  for (const f of contentChanged) bump(f);

  // the cascade: a reference to a file whose version moved changes the referring file
  const versionedTargets = (f: string): string[] => {
    const v = after.files.get(f)?.value;
    const out = new Set<string>();
    for (const x of refsOf(v)) {
      const tgt = resolveRef(f, x.ref)?.file;
      if (tgt && VERSIONED_KINDS.has(kindAfter(tgt) ?? 'unknown')) out.add(tgt);
    }
    return [...out].sort(codePointCompare);
  };
  const moved = (tgt: string) => versions.get(tgt) !== oldVersionOf(tgt) && oldVersionOf(tgt) !== undefined;
  const refMoved = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    for (const f of after.files.keys()) {
      if (!versionedTargets(f).some(moved)) continue;
      refMoved.add(f);
      if (bump(f)) changed = true;
    }
  }

  // an existing endpoint never takes a new major version: a breaking change goes into a new /api/v<n+1>/ endpoint (RV-006)
  const broken = [...bumps.values()].filter((b) => b.kind === 'endpoint' && b.major && b.from !== undefined);
  if (broken.length) throw new TicketError(`${t.tag}: breaking change to existing endpoints (${broken.map((b) => b.file).join(', ')}); version them with versionEndpoint`);

  // entries per file: the operations about it, the effects of other operations, the reference moves
  const entriesOf = (f: string): unknown[] => {
    const out: unknown[] = [];
    for (const c of r.changes) {
      const prims = c.prims.filter((p) => p.file === f || (carriedFrom.get(f) !== undefined && p.file === carriedFrom.get(f)));
      if (primaries.get(c.id) === f) out.push({ [c.op]: scoped(c, kindAfter(f)) });
      else for (const p of prims) out.push(effectEntry(c, p));
    }
    // a file created by the ticket has no earlier references to move
    for (const tgt of before.files.has(oldPathOf(f)) ? versionedTargets(f) : []) {
      if (!moved(tgt)) continue;
      out.push({ setRef: { from: `${relRef(f, oldPathOf(tgt))}#/${oldVersionOf(tgt)}`, to: `${relRef(f, tgt)}#/${versions.get(tgt)}` } });
    }
    const unique: unknown[] = [];
    const seen = new Set<string>();
    for (const e of out) { const k = canonicalJson(e); if (!seen.has(k)) { seen.add(k); unique.push(e); } }
    if (!unique.length && (contentChanged.has(f) || refMoved.has(f))) unique.push({ derived: f === 'openapi.yaml' ? 'root index' : kindAfter(f) === 'operation' ? 'supersede links' : 'derived values' });
    return unique;
  };

  const modelRefs: unknown[] = [];
  const endpointEntries: { route: string; entry: Record<string, unknown> }[] = [];
  const otherEntries: Record<string, unknown>[] = [];
  const otherFiles: string[] = [];
  for (const f of [...new Set([...contentChanged, ...refMoved])].sort(codePointCompare)) {
    const k = kindAfter(f);
    const entries = entriesOf(f);
    if (k && VERSIONED_KINDS.has(k)) {
      const v = versions.get(f)!;
      const h: History = histories.get(f) ?? {};
      const e: HistoryEntry = { tag: t.tag, changes: entries };
      h[v] = e;
      histories.set(f, h);
      modelRefs.push({ $ref: `../${f}#/${HISTORY_KEY}/${v}` });
    } else if (k === 'operation') {
      const route = str((after.files.get(f)!.value as Record<string, unknown>)['x-aspec-route']) ?? f;
      endpointEntries.push({ route, entry: { endpoint: route, version: endpointVersions.get(f), changes: entries } });
    } else {
      otherFiles.push(f);
      otherEntries.push({ file: f, changes: entries });
    }
  }
  const removedEntries = removed.map((f) => ({ removed: f }));
  endpointEntries.sort((a, b) => codePointCompare(a.route, b.route));
  const ticketFile: Record<string, unknown> = { migration: t.tag, tag: t.tag, title: t.title, changes: [...modelRefs, ...endpointEntries.map((e) => e.entry), ...otherEntries, ...removedEntries] };
  const tree: RevTree = { ...rt, state: after, versions, histories, endpointVersions };
  return { tree, ticketFile, bumps: [...bumps.values()].sort((a, b) => codePointCompare(a.file, b.file)), otherFiles };
}

