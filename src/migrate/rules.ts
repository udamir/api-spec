/**
 * MI rules (Migrations design §8.1). Findings in a migration are located by change ID (`identityPath`), with fixed
 * message templates; variable values go to `actual`/`expected`.
 */
import { canonicalJson, codePointCompare, isPlainObject } from '../util/canon.ts';
import { makeFinding, type Finding, type Level } from '../report/types.ts';
import type { TreeState } from '../change/state.ts';
import type { Migration, MigrateConfig, ChangelogEntry } from './types.ts';
import type { FileProblem } from './file.ts';

export const MI_RULES: Record<string, { level: Level; template: string; text: string; action: string }> = {
  'MI-001': { level: 'E', template: 'invalid-migration', text: 'The migration file is invalid: unknown key or operation, or a change that cannot be normalized to tree elements by identity.', action: 'Fix the migration file; see the operation catalogue.' },
  'MI-002': { level: 'E', template: 'ticket', text: 'The migration has no ticket, the ticket does not match the ticket pattern, or it is not the branch ticket.', action: 'Set the ticket of the migration to the branch ticket.' },
  'MI-003': { level: 'E', template: 'precondition', text: 'A precondition of a change fails against the effective state at its base.', action: 'Realign the migration (aspec migrate rebase) or fix the change.' },
  'MI-004': { level: 'E', template: 'not-aligned', text: 'The migration is not aligned with main.', action: 'git rebase origin/main && aspec migrate rebase' },
  'MI-005': { level: 'E', template: 'result-check', text: 'The result of the migration fails check; each finding is mapped to the change that produced the element.', action: 'Fix the change named in the finding.' },
  'MI-006': { level: 'E', template: 'breaking', text: 'A change is breaking for an endpoint of the baseline and the migration does not version it, or a versioned endpoint does not resolve as before.', action: 'Add versionEndpoint for the endpoint (aspec migrate version-endpoint).' },
  'MI-007': { level: 'E', template: 'examples', text: 'An example is invalid after the change, a field was added without any example record, or a relation ID has no record.', action: 'Add or fix example records with setExample.' },
  'MI-008': { level: 'E', template: 'applied-modified', text: 'An applied migration was modified or removed: its hash differs from the changelog.', action: 'Restore the applied migration; use aspec migrate revert to undo a change.' },
  'MI-009': { level: 'E', template: 'materialized-edit', text: 'The branch modifies materialized files, the changelog or applied migrations.', action: 'Express the edit as an operation in the pending migration and revert the file.' },
  'MI-010': { level: 'E', template: 'pending-count', text: 'More pending migrations than allowed, a duplicate migration ID, or a migration name already applied.', action: 'Keep one pending migration per branch with a new name.' },
  'MI-011': { level: 'E', template: 'drift', text: 'The materialized tree differs from replaying the changelog from the last baseline.', action: 'Investigate manual edits; re-baseline if intended.' },
  'MI-012': { level: 'W', template: 'low-level', text: 'A low-level change where a semantic operation exists, or low-level changes need review under the repository policy.', action: 'Prefer the semantic operation named in the finding.' },
  'MI-014': { level: 'W', template: 'no-effect', text: 'A change has no effect at its base.', action: 'Remove the change.' },
  'MI-015': { level: 'W', template: 'no-inverse', text: 'A change has no inverse, so revert cannot undo it.', action: 'Add a test operation with the removed value before the remove.' },
  'MI-016': { level: 'E', template: 'apply-stuck', text: 'A pending migration on main is older than the apply timeout.', action: 'Check the apply job of the main pipeline.' },
  'MI-017': { level: 'W', template: 'remove-add', text: 'A removal and an addition with the same content in one migration: probably a rename or move.', action: 'Use the rename or move operation named in the finding.' },
  'MI-018': { level: 'W', template: 'preview-edited', text: 'Preview files were edited by hand; the edits are not part of the migration and are overwritten.', action: 'Write the edit as an operation in the migration.' },
  'MI-019': { level: 'E', template: 'conflict', text: 'A conflicted operation remains in the migration.', action: 'Resolve it with aspec migrate resolve or edit the conflict block.' },
};

export function miFinding(rule: string, file: string, change?: string, actual?: unknown, extra: { expected?: unknown; command?: string; fixability?: 'safe' | 'conditional' | 'manual'; level?: Level; related?: { file: string; pointer?: string; role: string }[] } = {}): Finding {
  const r = MI_RULES[rule]!;
  return makeFinding({
    rule, level: extra.level ?? r.level, file, pointer: '', identityPath: change ?? '', template: `${rule}:${r.template}`, text: r.text, action: r.action,
    ...(actual !== undefined ? { actual } : {}), ...(extra.expected !== undefined ? { expected: extra.expected } : {}),
    ...(extra.command ? { command: extra.command } : {}), fixability: extra.fixability ?? 'manual',
    ...(extra.related ? { related: extra.related.map((x) => ({ file: x.file, pointer: x.pointer ?? '', role: x.role })) } : {}),
  });
}

/** Change ID a finding is located at (`identityPath`). */
export const changeOf = (f: Finding): string | undefined => f.identityPath || undefined;

// ---------------------------------------------------------------------------------------------------------------

export function ruleFile(path: string, problems: FileProblem[]): Finding[] {
  return problems.map((p) => miFinding('MI-001', path, p.change, { problem: p.message, pointer: p.pointer }));
}

export function branchTicket(branch: string | undefined, cfg: MigrateConfig): string | undefined {
  if (!branch) return undefined;
  const m = new RegExp(cfg.branchPattern).exec(branch);
  return m?.groups?.ticket ?? m?.[1];
}

export function ruleTicket(path: string, m: Migration, cfg: MigrateConfig, branch?: string): Finding[] {
  if (!m.ticket || !new RegExp(cfg.ticketPattern).test(m.ticket)) return [miFinding('MI-002', path, undefined, { ticket: m.ticket || null }, { expected: cfg.ticketPattern })];
  const bt = branchTicket(branch, cfg);
  if (branch && bt !== m.ticket) return [miFinding('MI-002', path, undefined, { ticket: m.ticket, branch }, { expected: bt ?? null })];
  return [];
}

export interface MainInfo {
  /** last applied sequence number on main */
  lastSeq: string;
  /** pending migration IDs on main in merge order (between merge and apply) */
  pending: string[];
  /** entries applied after the migration's base */
  since: ChangelogEntry[];
}

/** Elements (files) a migration's normalized changes touched, for overlap alignment. */
export function touchedFiles(entries: ChangelogEntry[]): Set<string> {
  return new Set(entries.flatMap((e) => e.elements.map((x) => x.split('#')[0]!)));
}

export function ruleAlignment(path: string, m: Migration, main: MainInfo, cfg: MigrateConfig, branchFiles?: Set<string>): Finding[] {
  const head = main.pending.length ? main.pending[main.pending.length - 1]! : main.lastSeq;
  if (m.base === head) return [];
  if (cfg.alignment === 'overlap' && branchFiles) {
    const theirs = touchedFiles(main.since);
    const overlap = [...branchFiles].filter((f) => theirs.has(f)).sort(codePointCompare);
    if (!overlap.length && !main.pending.length) return [];
    return [miFinding('MI-004', path, undefined, { base: m.base, main: head, overlap }, { command: 'aspec migrate rebase' })];
  }
  return [miFinding('MI-004', path, undefined, { base: m.base, main: head }, { command: 'git rebase origin/main && aspec migrate rebase' })];
}

const MATERIALIZED = (root: string) => [root ? `${root}/` : '', 'openapi.yaml', 'model/', 'shared/', 'api/', 'exports/'];

/** MI-009: paths a branch changed (git diff base...HEAD) outside its own pending migration. */
export function ruleBranchPaths(changed: string[], opts: { treeRoot: string; onMain?: boolean; ownPending?: string[] }): Finding[] {
  const out: Finding[] = [];
  for (const p of [...changed].sort(codePointCompare)) {
    const materialized = MATERIALIZED(opts.treeRoot).some((x) => x && (p === x || p.startsWith(x))) || (opts.treeRoot === '' && p === 'openapi.yaml');
    const history = p === 'migrations/changelog.yaml' || p.startsWith('migrations/applied/') || p.startsWith('migrations/archive/');
    const pendingOnMain = opts.onMain && p.startsWith('migrations/pending/') && !(opts.ownPending ?? []).includes(p);
    if (materialized || history || pendingOnMain) out.push(miFinding('MI-009', p, undefined, { path: p }));
  }
  return out;
}

export function ruleCount(pendingOnBranch: string[], ids: string[], appliedIds: Set<string>, cfg: MigrateConfig, mainPendingIds: string[] = []): Finding[] {
  const out: Finding[] = [];
  if (pendingOnBranch.length > cfg.perBranch) out.push(miFinding('MI-010', pendingOnBranch[cfg.perBranch]!, undefined, { pending: pendingOnBranch.length }, { expected: cfg.perBranch }));
  const seen = new Set<string>();
  for (const [i, id] of ids.entries()) {
    if (seen.has(id) || mainPendingIds.includes(id)) out.push(miFinding('MI-010', pendingOnBranch[i] ?? '', undefined, { duplicate: id }));
    if (appliedIds.has(id)) out.push(miFinding('MI-010', pendingOnBranch[i] ?? '', undefined, { alreadyApplied: id }));
    seen.add(id);
  }
  return out;
}

const SEMANTIC_HINT: [RegExp, string][] = [
  [/^\/properties\/[^/]+$/, 'addField, removeField or changeField'],
  [/^\/properties\/[^/]+\/description$/, 'setFieldDoc'],
  [/^\/properties\/[^/]+\/(maxLength|minLength|maximum|minimum|pattern|enum|maxItems|minItems)$/, 'tightenField or loosenField'],
  [/^\/allOf\/1\/required/, 'requireField or unrequireField'],
  [/^\/allOf\/1\/properties\/[^/]+$/, 'excludeField, exposeField or tightenInView'],
  [/^\/parameters\//, 'changeEndpoint addParameter, removeParameter or changeParameter'],
  [/^\/responses\//, 'changeEndpoint addResponse, removeResponse, changeResponse or setResponseDoc'],
  [/^\/(summary|description|tags)$/, 'changeEndpoint setSummary, setDescription or setTags'],
  [/^\/enum/, 'addEnumValue or removeEnumValue'],
  [/^\/info/, 'setInfo'],
];

/** Semantic operation that covers a JSON Patch path (undefined when the catalogue lacks one). */
export function semanticFor(pointer: string): string | undefined {
  const p = pointer.replace(/\/@\[[^\]]*\]/g, '/0');
  return SEMANTIC_HINT.find(([re]) => re.test(p))?.[1];
}

export function ruleLowLevel(path: string, m: Migration, cfg: MigrateConfig): Finding[] {
  const out: Finding[] = [];
  for (const c of m.changes) {
    if (c.op !== 'jsonPatch' && c.op !== 'mergePatch' && c.op !== 'overlay') continue;
    let hint: string | undefined;
    if (c.op === 'jsonPatch' && Array.isArray(c.args.ops)) hint = (c.args.ops as { path?: string; op?: string }[]).filter((o) => o.op !== 'test').map((o) => semanticFor(String(o.path))).find(Boolean);
    if (hint || cfg.lowLevel === 'review') out.push(miFinding('MI-012', path, c.id, { format: c.op, ...(hint ? { semantic: hint } : {}), ...(cfg.lowLevel === 'review' ? { review: 'code-owner approval' } : {}) }));
  }
  return out;
}

export function ruleNoEffect(path: string, ids: string[]): Finding[] { return ids.map((id) => miFinding('MI-014', path, id, { change: id })); }

export function ruleInverse(path: string, m: Migration): Finding[] {
  const out: Finding[] = [];
  for (const c of m.changes) {
    if (c.op === 'overlay' && Array.isArray(c.args.actions) && (c.args.actions as Record<string, unknown>[]).some((a) => a.remove === true)) { out.push(miFinding('MI-015', path, c.id, { format: 'overlay', reason: 'remove action' })); continue; }
    if (c.op !== 'jsonPatch' || !Array.isArray(c.args.ops)) continue;
    const ops = c.args.ops as { op: string; path: string }[];
    ops.forEach((o, i) => {
      if (o.op !== 'remove' && o.op !== 'replace' && o.op !== 'move') return;
      const tested = ops.slice(0, i).some((t) => t.op === 'test' && (t.path === o.path || (o.op === 'move' && t.path === (o as { from?: string }).from)));
      if (!tested) out.push(miFinding('MI-015', path, c.id, { op: o.op, path: o.path }));
    });
  }
  return out;
}

export function rulePendingAge(pending: { path: string; mergedAtMs: number }[], nowMs: number, cfg: MigrateConfig): Finding[] {
  return pending.filter((p) => nowMs - p.mergedAtMs > cfg.applyTimeoutMinutes * 60_000).map((p) => miFinding('MI-016', p.path, undefined, { ageMinutes: Math.floor((nowMs - p.mergedAtMs) / 60_000) }, { expected: cfg.applyTimeoutMinutes }));
}

const PAIRS: [string, string, string, (a: Record<string, unknown>) => string][] = [
  ['removeField', 'addField', 'renameField', (a) => canonicalJson(a.schema ?? null)],
  ['deleteEntity', 'createEntity', 'renameEntity', (a) => canonicalJson(a.schema ?? null)],
  ['removeEndpoint', 'createEndpoint', 'moveEndpoint', (a) => canonicalJson(a.operation ?? null)],
  ['deleteView', 'createView', 'createView with the old name (or a view rename)', (a) => canonicalJson(a.schema ?? null)],
  ['deleteSchema', 'createSchema', 'changeSchema', (a) => canonicalJson(a.value ?? null)],
];

/** MI-017: a removal and an addition with the same content (needs the removed content: `before`). */
export function ruleRemoveAdd(path: string, m: Migration, before: TreeState, removedContent: (op: string, args: Record<string, unknown>, s: TreeState) => string | undefined): Finding[] {
  const out: Finding[] = [];
  for (const [rem, add, suggest, key] of PAIRS) {
    for (const r of m.changes.filter((c) => c.op === rem)) {
      const content = removedContent(rem, r.args, before);
      if (content === undefined) continue;
      const a = m.changes.find((c) => c.op === add && key(c.args) === content);
      if (a) out.push(miFinding('MI-017', path, a.id, { removed: r.id, added: a.id }, { expected: suggest }));
    }
  }
  return out;
}

export function ruleConflicts(path: string, m: Migration): Finding[] {
  return m.changes.filter((c) => c.conflict).map((c) => miFinding('MI-019', path, c.id, { conflict: c.conflict!.id, kind: c.conflict!.kind }));
}

export { isPlainObject };
