/**
 * Change-control rules CC-001 to CC-014 (EMD §13.7). Rules that need a baseline run only when a change context is
 * attached to the tree (`src/workflow/analysis.ts`: `attachChange`, done by `checkChange` and `prepare`); the local
 * rules (CC-005, CC-008, CC-009, the record part of CC-010, CC-014) run on every tree but find nothing on trees
 * without entities, stamps or supersede links, so v1.8 trees are unaffected. Messages are fixed templates; API content
 * goes to `actual`/`expected`.
 */
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../../util/canon.ts';
import type { Finding, FindingInput } from '../../report/types.ts';
import type { Tree } from '../../layout/tree.ts';
import type { RepoPath } from '../../store/store.ts';
import type { RuleContext, RuleDefinition } from '../registry.ts';
import { mk } from './util.ts';
import { analyzeChange, changeContextOf, type ChangeAnalysis } from '../../workflow/analysis.ts';
import { changeConfig } from '../../workflow/config.ts';
import { elementsOf, expectedUses, isEntityTree } from '../../workflow/elements.ts';
import { maskedEndpoints, renderDoc } from '../../workflow/endpoints.ts';
import { blockValue, maskValue, readRev, REV_KEY, sameBlock, stampPart, trimHistory } from '../../workflow/rev.ts';
import { entityIndex } from '../../entity/model.ts';
import { inlineRefs } from '../../entity/resolve.ts';
import { applyPrims, diffStates, stateDigest, stateFromTree, type TreeState } from '../../change/state.ts';
import { rootIndexEnabled } from '../../layout/rootIndex.ts';
import { openApiAjv } from '../../util/ajv.ts';

/** Fixed message templates (never API content). */
export const CC_TEMPLATES: Record<string, string> = {
  'CC-001:no-ticket': 'The branch has no ticket: neither the branch name nor --ticket gives one.',
  'CC-001:pattern': 'The ticket ID does not match change.ticketPattern.',
  'CC-002:missing': 'A changed element has no stamp for this branch.',
  'CC-002:other-ticket': 'A changed element is stamped with a different ticket than the branch ticket.',
  'CC-003:stale': 'The stamp is stale: its revision is not the target revision plus one.',
  'CC-004:unchanged-stamped': 'An element the branch did not change has a changed stamp.',
  'CC-004:history-rewritten': 'The stamp history differs from the target history.',
  'CC-004:revision-lowered': 'The stamp revision is lower than on the merge base.',
  'CC-005:uses': 'x-aspec-rev.uses does not match the entity revisions the operation resolves through.',
  'CC-006:breaking': 'A breaking change to an endpoint that exists in the baseline; create a successor version instead.',
  'CC-006:removal': 'An endpoint that exists in the baseline was removed without deprecation and successor.',
  'CC-007:superseded-changed': 'A superseded endpoint no longer resolves to the same operation as in the baseline.',
  'CC-008:missing-back-link': 'The supersede link has no matching link in the other operation.',
  'CC-008:dangling': 'The supersede link names an operation that does not exist.',
  'CC-008:not-deprecated': 'A superseded operation is not deprecated.',
  'CC-009:relation': 'x-aspec-relation names an entity that does not exist.',
  'CC-009:uses': 'x-aspec-rev.uses names an entity that does not exist.',
  'CC-009:link-operation': 'A response link names an operation that does not exist.',
  'CC-010:record-invalid': 'An entity example record does not validate against its entity.',
  'CC-010:view-record': 'An entity example record, projected through a view, does not validate against the view.',
  'CC-010:relation-id': 'A relation ID in an example record has no record in the related entity.',
  'CC-010:field-uncovered': 'A field added by the branch appears in no example record of its entity.',
  'CC-011:target-moved': 'The target changed an element the branch also changed since the merge base.',
  'CC-012:multi-ticket': 'The branch stamps elements with more than one ticket.',
  'CC-013:delta-inexact': 'The delta applied to the merge base does not reproduce the API content of HEAD.',
  'CC-014:unused-fork': 'An entity fork is not referenced by any view or operation.',
  'CC-014:unneeded-version': 'A successor endpoint resolves to the same bodies as the endpoint it supersedes.',
};

type Make = Omit<Parameters<typeof mk>[1], 'rule' | 'level' | 'text'>;
const f = (tree: Tree, rule: string, level: 'E' | 'W' | 'I', i: Make): Finding => mk(tree, { rule, level, text: CC_TEMPLATES[`${rule}:${i.template}`] ?? `Rule ${rule} reported a finding.`, ...i });

const IN_DEPS = ['IN-001', 'IN-002', 'IN-003', 'IN-004'];

function rule(id: string, title: string, level: 'E' | 'W', evaluate: (ctx: RuleContext) => Promise<Finding[]> | Finding[], extra: Partial<RuleDefinition> = {}): RuleDefinition {
  return {
    id, version: 1, family: 'CC' as RuleDefinition['family'], title, stage: 'deferred', level, configurable: false, disableable: false,
    dependsOn: IN_DEPS, cacheScope: 'document', evaluate: evaluate as RuleDefinition['evaluate'], ...extra,
  };
}

async function withAnalysis(ctx: RuleContext, fn: (a: ChangeAnalysis) => Finding[] | Promise<Finding[]>): Promise<Finding[]> {
  const p = analyzeChange(ctx.tree);
  if (!p) return [];
  return fn(await p);
}

const targetArg = (a: ChangeAnalysis) => a.ctx.targetSha ?? '<target>';
const prepareCmd = (a: ChangeAnalysis) => `aspec prepare --target ${targetArg(a)}`;
const stampPtr = `/${REV_KEY}`;

/** Elements whose own content the branch changed (not resolved-only), and the new stamp check helpers. */
function newStamp(a: ChangeAnalysis, id: string): { has: boolean; rev: number; ticket?: string } {
  const bH = a.el.head.elements.get(id)?.block;
  const bB = a.el.base.elements.get(id)?.block;
  const rev = bH?.revision ?? 0;
  const t = bH?.changes[String(rev)];
  // a new stamp: a higher revision, or the base's revision with another ticket (a stamp that a merge left stale)
  const has = rev > (bB?.revision ?? 0) || (rev > 0 && rev === (bB?.revision ?? 0) && t !== bB?.changes[String(rev)]);
  return { has, rev, ...(t ? { ticket: t } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------
// CC-001 to CC-004, CC-011, CC-012: tickets and stamps

const CC_001 = rule('CC-001', 'ticket', 'E', (ctx) => withAnalysis(ctx, (a) => {
  const t = a.ctx.ticket;
  if (t.ticket) return [];
  return [f(ctx.tree, 'CC-001', 'E', {
    template: t.problem === 'pattern' ? 'pattern' : 'no-ticket', actual: { branch: t.branch ?? null, candidate: t.candidate ?? null }, expected: a.cfg.ticketPattern,
    fixability: 'manual', action: 'Rename the branch so that it contains the ticket ID, or pass --ticket.', command: 'aspec prepare --ticket <TICKET-ID>',
  })];
}));

const CC_002 = rule('CC-002', 'stamp-missing', 'E', (ctx) => withAnalysis(ctx, (a) => {
  const out: Finding[] = [];
  const ticket = a.ctx.ticket.ticket;
  for (const id of a.branch.stamped) {
    const e = a.el.head.elements.get(id);
    if (!e?.stampFile) continue;
    const s = newStamp(a, id);
    if (!s.has) out.push(f(ctx.tree, 'CC-002', 'E', { template: 'missing', file: e.stampFile, pointer: '', actual: { element: id }, fixability: 'safe', action: 'Run aspec prepare.', command: prepareCmd(a) }));
    else if (ticket && s.ticket !== ticket) out.push(f(ctx.tree, 'CC-002', 'E', { template: 'other-ticket', file: e.stampFile, pointer: stampPtr, actual: { element: id, ticket: s.ticket ?? null }, expected: ticket, fixability: 'safe', action: 'Run aspec prepare.', command: prepareCmd(a) }));
  }
  return out;
}));

const CC_003 = rule('CC-003', 'stamp-stale', 'E', (ctx) => withAnalysis(ctx, (a) => {
  const out: Finding[] = [];
  const clashes = new Set(clashIds(a));
  for (const id of a.branch.stamped) {
    const e = a.el.head.elements.get(id);
    if (!e?.stampFile) continue;
    const s = newStamp(a, id);
    if (!s.has) continue;
    const rT = a.el.target.elements.get(id)?.block?.revision ?? 0;
    if (s.rev === rT + 1) continue;
    out.push(f(ctx.tree, 'CC-003', 'E', {
      template: 'stale', file: e.stampFile, pointer: stampPtr, actual: { element: id, revision: s.rev }, expected: { revision: rT + 1, targetRevision: rT },
      fixability: 'safe', action: clashes.has(id) ? 'The target also changed this element: run aspec rebase.' : 'Run aspec prepare against the current target.',
      command: clashes.has(id) ? `aspec rebase --onto ${targetArg(a)}` : prepareCmd(a),
    }));
  }
  return out;
}));

const CC_004 = rule('CC-004', 'stamp-edited', 'E', (ctx) => withAnalysis(ctx, (a) => {
  const out: Finding[] = [];
  const stamped = new Set(a.branch.stamped);
  const limit = a.cfg.historyLimit;
  for (const [id, e] of a.el.head.elements) {
    if (!e.stampFile) continue;
    const bH = e.block;
    const bB = a.el.base.elements.get(id)?.block;
    const fix = { fixability: 'safe' as const, action: 'Run aspec prepare; it restores derived stamps.', command: prepareCmd(a) };
    if ((bH?.revision ?? 0) < (bB?.revision ?? 0)) { out.push(f(ctx.tree, 'CC-004', 'E', { template: 'revision-lowered', file: e.stampFile, pointer: stampPtr, actual: bH?.revision ?? 0, expected: bB?.revision ?? 0, ...fix })); continue; }
    if (!stamped.has(id)) {
      if (a.el.base.elements.has(id) && !sameBlock(stampPart(bH), stampPart(bB))) out.push(f(ctx.tree, 'CC-004', 'E', { template: 'unchanged-stamped', file: e.stampFile, pointer: stampPtr, actual: blockValue(stampPart(bH)) ?? null, expected: blockValue(stampPart(bB)) ?? null, ...fix }));
      continue;
    }
    if (!bH || !newStamp(a, id).has) continue;
    // history: every entry below the new revision must be the target's (or the base's) entry
    const bT = a.el.target.elements.get(id)?.block;
    const known: Record<string, string> = { ...(bB?.changes ?? {}), ...(bT?.changes ?? {}) };
    const want = trimHistory({ ...known, [String(bH.revision)]: bH.changes[String(bH.revision)] ?? '' }, limit);
    const bad = Object.entries(bH.changes).some(([k, t]) => Number(k) !== bH.revision && known[k] !== undefined && known[k] !== t)
      || Object.keys(want).some((k) => Number(k) < bH.revision && known[k] !== undefined && bH.changes[k] === undefined && Number(k) <= (bT?.revision ?? bB?.revision ?? 0));
    if (bad) out.push(f(ctx.tree, 'CC-004', 'E', { template: 'history-rewritten', file: e.stampFile, pointer: `${stampPtr}/changes`, actual: bH.changes, expected: want, ...fix }));
  }
  return out;
}));

/** Elements whose own content changed on both sides since the merge base, to different results. */
function clashIds(a: ChangeAnalysis): string[] {
  if (!a.targetMoves) return [];
  const own = (cs: ChangeAnalysis['branch']) => new Set([...cs.changed, ...cs.added, ...cs.removed]);
  const b = own(a.branch);
  const t = own(a.targetMoves);
  const out: string[] = [];
  for (const id of b) {
    if (!t.has(id)) continue;
    if (a.el.head.elements.get(id)?.digest === a.el.target.elements.get(id)?.digest) continue; // same change on both sides
    out.push(id);
  }
  return out.sort(codePointCompare);
}

const CC_011 = rule('CC-011', 'target-moved', 'E', (ctx) => withAnalysis(ctx, (a) => {
  return clashIds(a).map((id) => {
    const e = a.el.head.elements.get(id) ?? a.el.target.elements.get(id);
    return f(ctx.tree, 'CC-011', 'E', {
      template: 'target-moved', ...(e?.stampFile ? { file: e.stampFile, pointer: '' } : {}), actual: { element: id },
      fixability: 'conditional', action: 'Rebase the branch onto the target by replaying its delta.', command: `aspec rebase --onto ${targetArg(a)}`,
    });
  });
}));

const CC_012 = rule('CC-012', 'multi-ticket', 'E', (ctx) => withAnalysis(ctx, (a) => {
  if (a.cfg.allowMultiTicket) return [];
  const tickets = new Map<string, string[]>();
  for (const [id, e] of a.el.head.elements) {
    const bH = e.block;
    if (!bH) continue;
    const from = a.el.base.elements.get(id)?.block?.revision ?? 0;
    for (const [k, t] of Object.entries(bH.changes)) if (Number(k) > from) { const l = tickets.get(t) ?? []; l.push(e.stampFile!); tickets.set(t, l); }
  }
  if (tickets.size <= 1) return [];
  const names = [...tickets.keys()].sort(codePointCompare);
  const first = tickets.get(names[0]!)![0]!;
  return [f(ctx.tree, 'CC-012', 'E', {
    template: 'multi-ticket', file: first, pointer: stampPtr, actual: names, expected: a.ctx.ticket.ticket ?? null,
    related: names.slice(1).map((t) => ({ file: tickets.get(t)![0]!, pointer: stampPtr, role: 'other-ticket' })),
    fixability: 'manual', action: 'Split the branch per ticket, or set change.allowMultiTicket.',
  })];
}));

// ---------------------------------------------------------------------------------------------------------------
// CC-005, CC-009: derived links (local)

function hasStamps(tree: Tree): boolean {
  for (const e of elementsOf(tree).elements.values()) if (e.block) return true;
  return false;
}

const CC_005 = rule('CC-005', 'uses', 'E', (ctx) => {
  const tree = ctx.tree;
  if (!isEntityTree(tree) || !hasStamps(tree)) return [];
  const cfg = changeConfig(changeContextOf(tree)?.config);
  const el = elementsOf(tree);
  const revOf = (e: string) => el.elements.get(`entity:${e}`)?.block?.revision ?? 0;
  const out: Finding[] = [];
  for (const e of el.elements.values()) {
    if (e.kind !== 'operation' || !e.stampFile) continue;
    if (cfg.usesIn === 'stamped-operations' && !(e.block && e.block.revision > 0)) continue;
    const want = expectedUses(tree, e.stampFile, revOf);
    const have = e.block?.uses ?? {};
    if (canonicalJson(want) === canonicalJson(have)) continue;
    const exists = !!e.block?.uses;
    const hasBlock = !!e.block;
    const patch = Object.keys(want).length
      ? [hasBlock ? { op: exists ? 'replace' as const : 'add' as const, path: `${stampPtr}/uses`, value: want } : { op: 'add' as const, path: stampPtr, value: { uses: want } }]
      : [{ op: 'remove' as const, path: `${stampPtr}/uses` }];
    out.push(f(tree, 'CC-005', 'E', {
      template: 'uses', file: e.stampFile, pointer: exists ? `${stampPtr}/uses` : '', actual: have, expected: want, patch,
      fileSha256: tree.file(e.stampFile)!.sha256, fixability: 'safe', action: 'Run aspec prepare (or apply the exported patch).', command: 'aspec prepare',
    }));
  }
  return out;
});

const CC_009 = rule('CC-009', 'dangling-link', 'E', (ctx) => {
  const tree = ctx.tree;
  if (!isEntityTree(tree)) return [];
  const idx = entityIndex(tree);
  const out: Finding[] = [];
  for (const e of idx.entities.values()) {
    for (const [field, target] of Object.entries(e.relations)) {
      if (idx.entities.has(target)) continue;
      out.push(f(tree, 'CC-009', 'E', { template: 'relation', file: e.file, pointer: `/properties/${field}/x-aspec-relation`, actual: target, fixability: 'manual', action: 'Name an existing entity or remove the relation annotation.' }));
    }
  }
  const el = elementsOf(tree);
  for (const e of el.elements.values()) {
    if (e.kind !== 'operation' || !e.stampFile) continue;
    for (const n of Object.keys(e.block?.uses ?? {})) if (!idx.entities.has(n)) out.push(f(tree, 'CC-009', 'E', { template: 'uses', file: e.stampFile, pointer: `${stampPtr}/uses/${n}`, actual: n, fixability: 'safe', action: 'Run aspec prepare.', command: 'aspec prepare' }));
    const v = tree.file(e.stampFile)!.value;
    const responses = isPlainObject(v) && isPlainObject(v.responses) ? v.responses : {};
    for (const [st, r] of Object.entries(responses)) {
      if (!isPlainObject(r) || !isPlainObject(r.links)) continue;
      for (const [ln, l] of Object.entries(r.links)) {
        if (isPlainObject(l) && typeof l.operationId === 'string' && !tree.operations.has(l.operationId)) {
          out.push(f(tree, 'CC-009', 'E', { template: 'link-operation', file: e.stampFile, pointer: `/responses/${st}/links/${ln}/operationId`, actual: l.operationId, fixability: 'manual', action: 'Name an existing operation.' }));
        }
      }
    }
  }
  return out;
});

// ---------------------------------------------------------------------------------------------------------------
// CC-006, CC-007, CC-008, CC-014: breaking changes and versions

const SUPERSEDED_BY = 'x-aspec-superseded-by';
const SUPERSEDES = 'x-aspec-supersedes';

function opValue(tree: Tree, opId: string): Record<string, unknown> | undefined {
  const file = tree.operations.get(opId)?.file;
  const v = file ? tree.file(file)?.value : undefined;
  return isPlainObject(v) ? v : undefined;
}

/** Breaking findings of a branch: per endpoint that exists in the baseline (shared by `check` and `prepare`). */
export async function breakingEndpoints(a: { base: Tree; target: Tree; head: Tree; classes: ChangeAnalysis['classes'] }): Promise<{ key: string; operationId?: string; kind: 'breaking' | 'removal'; file?: RepoPath }[]> {
  const inTarget = await maskedEndpoints(a.target);
  const inBase = await maskedEndpoints(a.base);
  const out: { key: string; operationId?: string; kind: 'breaking' | 'removal'; file?: RepoPath }[] = [];
  for (const c of a.classes.values()) {
    if (!inTarget.has(c.key) || !inBase.has(c.key)) continue;
    const opId = c.operationId;
    if (c.class === 'breaking') out.push({ key: c.key, ...(opId ? { operationId: opId } : {}), kind: 'breaking', ...(opId && a.head.operations.get(opId)?.file ? { file: a.head.operations.get(opId)!.file! } : {}) });
    else if (c.class === 'removed') {
      const tv = opId ? opValue(a.target, opId) : undefined;
      const succ = tv && typeof tv[SUPERSEDED_BY] === 'string' ? (tv[SUPERSEDED_BY] as string) : undefined;
      const ok = tv?.deprecated === true && !!succ && a.head.operations.has(succ);
      if (!ok) out.push({ key: c.key, ...(opId ? { operationId: opId } : {}), kind: 'removal', ...(opId && a.target.operations.get(opId)?.file ? { file: a.target.operations.get(opId)!.file! } : {}) });
    }
  }
  return out;
}

const CC_006 = rule('CC-006', 'breaking-change', 'E', (ctx) => withAnalysis(ctx, async (a) => {
  const list = await breakingEndpoints({ base: a.base, target: a.target, head: a.head, classes: a.classes });
  return list.map((b) => f(ctx.tree, 'CC-006', 'E', {
    template: b.kind === 'breaking' ? 'breaking' : 'removal', ...(b.file ? { file: b.file, pointer: '' } : {}),
    context: { ...(b.operationId ? { operationId: b.operationId } : {}), route: b.key },
    actual: b.kind === 'breaking' ? (a.classes.get(b.key)?.changes ?? []).filter((c) => c.class === 'breaking').map((c) => ({ path: c.identityPath, rule: c.rule ?? null, direction: c.direction ?? null })) : { removed: b.key },
    fixability: 'conditional', action: b.kind === 'breaking' ? 'Create the next API version of the endpoint and move the breaking edits there.' : 'Restore the endpoint, deprecate it and create its successor first.',
    command: b.kind === 'breaking' ? `aspec version ${b.operationId ?? b.key}` : `aspec version ${b.operationId ?? b.key} --restore`,
  }));
}));

function withoutVersionMarks(v: unknown): string {
  if (!isPlainObject(v)) return canonicalJson(v);
  const c: Record<string, unknown> = { ...v };
  delete c.deprecated;
  delete c[SUPERSEDED_BY];
  delete c[SUPERSEDES];
  return canonicalJson(c);
}

const CC_007 = rule('CC-007', 'superseded-unchanged', 'E', (ctx) => withAnalysis(ctx, async (a) => {
  const out: Finding[] = [];
  const hE = await maskedEndpoints(a.head);
  const tE = await maskedEndpoints(a.target);
  for (const [k, e] of hE) {
    if (!e.operationId) continue;
    const hv = opValue(a.head, e.operationId);
    if (!hv || typeof hv[SUPERSEDED_BY] !== 'string') continue;
    const t = tE.get(k);
    if (!t) continue;
    if (withoutVersionMarks(e.value) === withoutVersionMarks(t.value)) continue;
    out.push(f(ctx.tree, 'CC-007', 'E', {
      template: 'superseded-changed', file: a.head.operations.get(e.operationId)!.file!, pointer: '', context: { operationId: e.operationId, route: k },
      fixability: 'conditional', action: 'Restore the superseded endpoint to its baseline content and keep the edits in the successor.', command: `aspec version ${e.operationId} --repair`,
    }));
  }
  return out;
}));

const CC_008 = rule('CC-008', 'supersede-links', 'E', (ctx) => {
  const tree = ctx.tree;
  const out: Finding[] = [];
  for (const [opId, op] of [...tree.operations].sort((x, y) => codePointCompare(x[0], y[0]))) {
    const file = op.file;
    const v = file ? tree.file(file)?.value : undefined;
    if (!file || !isPlainObject(v)) continue;
    const by = v[SUPERSEDED_BY];
    const sup = v[SUPERSEDES];
    if (typeof by === 'string') {
      const succ = opValue(tree, by);
      if (!succ) out.push(f(tree, 'CC-008', 'E', { template: 'dangling', file, pointer: `/${SUPERSEDED_BY}`, actual: by, fixability: 'manual', action: 'Name an existing successor operation.' }));
      else if (succ[SUPERSEDES] !== opId) {
        const sf = tree.operations.get(by)!.file!;
        out.push(f(tree, 'CC-008', 'E', { template: 'missing-back-link', file: sf, pointer: '', actual: succ[SUPERSEDES] ?? null, expected: opId, patch: [{ op: succ[SUPERSEDES] === undefined ? 'add' : 'replace', path: `/${SUPERSEDES}`, value: opId }], fileSha256: tree.file(sf)!.sha256, fixability: 'safe', action: 'Add the supersedes link to the successor.', command: 'aspec prepare' }));
      }
      if (v.deprecated !== true) out.push(f(tree, 'CC-008', 'E', { template: 'not-deprecated', file, pointer: '', actual: v.deprecated ?? null, expected: true, patch: [{ op: v.deprecated === undefined ? 'add' : 'replace', path: '/deprecated', value: true }], fileSha256: tree.file(file)!.sha256, fixability: 'safe', action: 'Deprecate the superseded operation.', command: 'aspec prepare' }));
    }
    if (typeof sup === 'string') {
      const pred = opValue(tree, sup);
      if (!pred) out.push(f(tree, 'CC-008', 'E', { template: 'dangling', file, pointer: `/${SUPERSEDES}`, actual: sup, fixability: 'manual', action: 'Name an existing predecessor operation.' }));
      else if (pred[SUPERSEDED_BY] !== opId) {
        const pf = tree.operations.get(sup)!.file!;
        out.push(f(tree, 'CC-008', 'E', { template: 'missing-back-link', file: pf, pointer: '', actual: pred[SUPERSEDED_BY] ?? null, expected: opId, patch: [{ op: pred[SUPERSEDED_BY] === undefined ? 'add' : 'replace', path: `/${SUPERSEDED_BY}`, value: opId }], fileSha256: tree.file(pf)!.sha256, fixability: 'safe', action: 'Add the superseded-by link to the predecessor and deprecate it.', command: 'aspec prepare' }));
      }
    }
  }
  // a pair is reported once even when both directions are checked
  const seen = new Set<string>();
  return out.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
});

const CC_014 = rule('CC-014', 'unneeded-version', 'W', async (ctx) => {
  const tree = ctx.tree;
  const out: Finding[] = [];
  if (isEntityTree(tree)) {
    // entity forks (model/v<n>/<E>/) that nothing outside the fork references
    for (const e of elementsOf(tree).elements.values()) {
      if (e.kind !== 'entity' || !e.stampFile || !/^model\/v\d+\//.test(tree.relOf(e.stampFile))) continue;
      const members = new Set(e.files);
      const used = [...ctx.graph.inbound.entries()].some(([to, edges]) => members.has(to) && edges.some((x) => !members.has(x.from)));
      if (!used) out.push(f(tree, 'CC-014', 'W', { template: 'unused-fork', file: e.stampFile, pointer: '', actual: e.name, fixability: 'manual', action: 'Remove the fork or reference it from the v<n+1> views.' }));
    }
  }
  const succ = [...tree.operations].filter(([, op]) => { const v = op.file ? tree.file(op.file)?.value : undefined; return isPlainObject(v) && typeof v[SUPERSEDES] === 'string'; });
  if (succ.length) {
    const eps = await maskedEndpoints(tree);
    const byOp = new Map([...eps.values()].filter((e) => e.operationId).map((e) => [e.operationId!, e]));
    const body = (v: unknown) => (isPlainObject(v) ? canonicalJson({ p: v.parameters ?? null, r: v.requestBody ?? null, s: v.responses ?? null }) : '');
    for (const [opId, op] of succ) {
      const pred = (tree.file(op.file!)!.value as Record<string, unknown>)[SUPERSEDES] as string;
      const a = byOp.get(opId), b = byOp.get(pred);
      if (a && b && body(a.value) === body(b.value)) out.push(f(tree, 'CC-014', 'W', { template: 'unneeded-version', file: op.file!, pointer: `/${SUPERSEDES}`, actual: { operation: opId, supersedes: pred }, fixability: 'manual', action: 'Remove the successor if the version is not needed.' }));
    }
  }
  return out;
});

// ---------------------------------------------------------------------------------------------------------------
// CC-010: examples

const validators = new WeakMap<object, (s: object) => (v: unknown) => string[]>();
function validatorFor(doc: Record<string, unknown>) {
  let v = validators.get(doc);
  if (!v) {
    const ajv = openApiAjv();
    const cache = new Map<string, ReturnType<typeof ajv.compile>>();
    v = (schema: object) => {
      const k = canonicalJson(schema);
      let fn = cache.get(k);
      if (!fn) cache.set(k, (fn = ajv.compile(schema)));
      return (value: unknown) => (fn!(value) ? [] : (fn!.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.keyword}`));
    };
    validators.set(doc, v);
  }
  return v;
}

/** A schema value ajv can compile (non-schemas become the empty schema). */
function forValidation(s: unknown): object {
  return (isPlainObject(s) || typeof s === 'boolean' ? s : {}) as object;
}

export async function exampleFindings(tree: Tree, addedFields?: Map<string, string[]>): Promise<Finding[]> {
  if (!isEntityTree(tree)) return [];
  const idx = entityIndex(tree);
  const withRecords = [...idx.entities.values()].filter((e) => e.examplesFile);
  if (!withRecords.length && !addedFields?.size) return [];
  const doc = await renderDoc(tree);
  const schemas = (isPlainObject(doc.components) && isPlainObject(doc.components.schemas) ? doc.components.schemas : {}) as Record<string, unknown>;
  const validate = validatorFor(doc);
  const out: Finding[] = [];
  const records = (name: string): Record<string, Record<string, unknown>> => {
    const e = idx.entities.get(name);
    const v = e?.examplesFile ? tree.file(e.examplesFile)?.value : undefined;
    return (isPlainObject(v) ? Object.fromEntries(Object.entries(v).filter(([, r]) => isPlainObject(r))) : {}) as Record<string, Record<string, unknown>>;
  };
  for (const e of withRecords) {
    const file = e.examplesFile!;
    const recs = records(e.name);
    const compName = tree.schemaByFile.get(e.file)?.name ?? e.name;
    const entitySchema = schemas[compName];
    for (const [rn, rec] of Object.entries(recs).sort((x, y) => codePointCompare(x[0], y[0]))) {
      if (entitySchema !== undefined) {
        const errs = validate(forValidation(inlineRefs(doc, clone(entitySchema))))(rec);
        if (errs.length) out.push(f(tree, 'CC-010', 'E', { template: 'record-invalid', file, pointer: `/${rn}`, actual: errs, expected: compName, fixability: 'manual', action: 'Edit the record so that it validates against the entity.' }));
      }
      for (const view of e.views.values()) {
        const vs = schemas[view.name];
        if (vs === undefined || view.malformed) continue;
        const projected: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(rec)) if (!view.excluded.includes(k) && (!view.closed || k in view.tightened || k in view.added || view.required.includes(k))) projected[k] = x;
        const errs = validate(forValidation(inlineRefs(doc, clone(vs))))(projected);
        if (errs.length) out.push(f(tree, 'CC-010', 'E', { template: 'view-record', file, pointer: `/${rn}`, actual: { view: view.name, errors: errs }, related: [{ file: view.file, pointer: '', role: 'view' }], fixability: 'manual', action: 'Select another record for this view or add a local example override.' }));
      }
      for (const [field, rel] of Object.entries(e.relations)) {
        const val = rec[field];
        if (val === undefined || val === null) continue;
        const ids = Object.values(records(rel)).map((r) => r.id);
        if (!ids.some((x) => canonicalJson(x) === canonicalJson(val))) out.push(f(tree, 'CC-010', 'E', { template: 'relation-id', file, pointer: `/${rn}/${field}`, actual: val, expected: { entity: rel }, fixability: 'manual', action: 'Use the ID of an existing record of the related entity, or add that record.' }));
      }
    }
  }
  for (const [entity, fields] of addedFields ?? []) {
    const e = idx.entities.get(entity);
    if (!e?.examplesFile) continue;
    const recs = Object.values(records(entity));
    for (const field of fields) if (!recs.some((r) => field in r)) out.push(f(tree, 'CC-010', 'E', { template: 'field-uncovered', file: e.examplesFile, pointer: '', actual: field, expected: { entity }, fixability: 'manual', action: 'Add the field to at least one example record of the entity.' }));
  }
  return out;
}

const CC_010 = rule('CC-010', 'examples', 'E', async (ctx) => {
  const p = analyzeChange(ctx.tree);
  let added: Map<string, string[]> | undefined;
  if (p) {
    const a = await p;
    added = new Map();
    const hi = entityIndex(a.head);
    const bi = entityIndex(a.base);
    for (const e of hi.entities.values()) {
      const before = bi.entities.get(e.name);
      const fields = Object.keys(e.fields).filter((k) => !before || !(k in before.fields)).sort(codePointCompare);
      if (fields.length && before) added.set(e.name, fields);
    }
  }
  return exampleFindings(ctx.tree, added);
});

// ---------------------------------------------------------------------------------------------------------------
// CC-013: delta exactness

/** State of a tree with derived values masked (stamps, root index). */
export function maskedState(tree: Tree): TreeState {
  const s = stateFromTree(tree);
  const ri = rootIndexEnabled(tree.manifest.layout);
  for (const [, fv] of s.files) fv.value = maskValue(fv.kind, fv.value, ri);
  return s;
}

const CC_013 = rule('CC-013', 'delta-exact', 'E', (ctx) => withAnalysis(ctx, (a) => {
  const b = maskedState(a.base);
  const h = maskedState(a.head);
  const prims = a.ctx.delta ?? diffStates(b, h);
  const r = applyPrims(b, prims);
  if (!r.failures.length && stateDigest(r.state) === stateDigest(h)) return [];
  return [f(ctx.tree, 'CC-013', 'E', { template: 'delta-inexact', actual: { failures: r.failures.length, operations: prims.length }, fixability: 'manual', action: 'Report a bug; never ignore this finding.' })];
}));

export const CHANGE_RULES: RuleDefinition[] = [CC_001, CC_002, CC_003, CC_004, CC_005, CC_006, CC_007, CC_008, CC_009, CC_010, CC_011, CC_012, CC_013, CC_014];

export type { FindingInput };
