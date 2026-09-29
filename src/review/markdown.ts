/**
 * `review --report md` (HLD §5.5 formats, DD §6.11.5, proposal P-2). Track D2.
 *
 * Untrusted content (paths, names, identity paths, values, commit authors) appears only inside code spans or fenced
 * blocks whose fence is longer than any run of the fence character in the content, so mentions, issue references,
 * links and HTML in API content are never interpreted. CLI-authored text is fixed wording and numbers.
 *
 * Size (P-2): when the rendering exceeds `mdMaxChars`, the per-operation section is collapsed first (one line per
 * operation, then a count), then the copy-group diffs, then the other optional sections; the verdict, policy, shared
 * and decision sections are always kept, and a truncated report links to the complete `review.json`/`review.md`.
 */
import { mdFencedBlock, mdInlineCode } from '../report/sanitize.ts';
import type { CopyGroupItem, CopyPartition, OperationItem, ReviewReport } from './types.ts';

export const DEFAULT_MD_MAX_CHARS = 60_000;

export interface MarkdownOptions {
  mdMaxChars?: number;
  /** URL of the CI artifact holding the complete report (http/https only) */
  artifactUrl?: string;
}

const code = (v: unknown): string => mdInlineCode(typeof v === 'string' ? v : JSON.stringify(v) ?? 'null');
const short = (v: unknown, n = 160): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? 'null';
  return code(s.length > n ? s.slice(0, n) + '…' : s);
};
const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? '' : 's'}`;

interface Level { perOp: 'full' | 'lines' | 'count'; groupDiffs: boolean; optional: 'full' | 'count' }

function verdictSection(r: ReviewReport): string {
  const v = r.verdict;
  const lines = ['## API review', ''];
  // the verdict text is built by apicli from counts and fixed words; it carries no API content except the partial reason
  const text = `${v.partial ? 'partial report; ' : ''}${v.text.replace(/partial: [^;]*;?\s*/, '')}`.replace(/[<>@#[\]`|*_\\]/g, (c) => `\\${c}`);
  lines.push(`**Verdict:** ${text}`);
  if (r.partialReason) lines.push('', `Status: incomplete. Reason: ${code(r.partialReason)}`);
  lines.push('', `Base ${code(r.base.rev)} (${r.base.state}), head ${code(r.head.rev)} (${r.head.state}).`);
  return lines.join('\n');
}

function policySection(r: ReviewReport): string {
  if (!r.policy.length) return '';
  const out = ['### Policy and provenance', ''];
  if (r.policyApprovalRequired) out.push('**Code-owner approval required** for the items marked (approval).', '');
  for (const p of r.policy) {
    const tag = p.approvalRequired ? ' (approval)' : '';
    let d = '';
    if (p.type === 'manifest') d = `manifest ${p.area} ${code(p.subject)}: ${short(p.before ?? '(absent)')} → ${short(p.after ?? '(absent)')}`;
    else if (p.type.startsWith('link-')) d = `${p.type.replace(/-/g, ' ')} ${code(p.subject)}${p.before || p.after ? ` (${[p.before, p.after].filter(Boolean).map((x) => code(x)).join(' → ')})` : ''}${p.group ? `, group ${code(p.group)}` : ''}`;
    else if (p.type === 'template-file') d = `template file changed (template ${code(p.subject)})${p.operations?.length ? `, marked parts in ${p.operations.map(code).join(', ')}` : ''}`;
    else d = `${p.type.replace(/-/g, ' ')} at ${code(p.subject)}${p.before !== undefined || p.after !== undefined ? `: ${short(p.before ?? '(absent)')} → ${short(p.after ?? '(absent)')}` : ''}`;
    out.push(`- ${code(p.file)}: ${d}${tag}`);
  }
  return out.join('\n');
}

function upstreamSection(r: ReviewReport, lvl: Level): string {
  const u = r.upstream;
  if (!u) return '';
  const out = ['### Upstream change', ''];
  out.push(u.verified ? `Verified against the post-sync digest; ${plural(u.entries.length, 'ledger entry')} attributed to the sync.` : '**Unverified**: no commit has the recorded post-sync digest; every tree change is shown as an ordinary change.');
  if (lvl.optional === 'count') return out.join('\n');
  for (const rec of u.records) {
    out.push(`- ${code(rec.file)} source ${code(rec.source)}: ${rec.verified ? `sync commit ${code(rec.syncCommit)}` : `unverified (${code(rec.reason ?? '')})`}`);
    if (rec.summary) out.push(`  - upstream summary: ${short(rec.summary, 300)}`);
    for (const d of rec.decisions) out.push(`  - decision ${code(d.conflictId)} ${code(d.take)} by ${code(d.by)}`);
  }
  return out.join('\n');
}

function sharedSection(r: ReviewReport): string {
  if (!r.shared.length) return '';
  const out = ['### Shared changes', ''];
  for (const s of r.shared) {
    const c = s.classification;
    out.push(`- ${code(s.file)} (${s.status}): ${c.overall ?? 'no API change'}${c.request || c.response ? ` (request side ${c.request ?? 'none'}, response side ${c.response ?? 'none'})` : ''}`);
    for (const ch of s.changes.slice(0, 20)) out.push(`  - ${code(ch.identityPath)} ${ch.action}${ch.direction ? `, ${ch.direction} side` : ''} (${ch.class})`);
    if (s.operations.length) out.push(`  - reaches ${plural(s.operations.length, 'operation')}: ${s.operations.map((o) => `${code(o.operationId)} (${o.useClasses.join('/')}: ${o.class})`).join(', ')}`);
    const nu = s.copies.filter((x) => !x.updated), du = s.derived.filter((x) => !x.updated);
    if (s.copies.length) out.push(`  - linked copies: ${s.copies.map((x) => code(x.file)).join(', ')}${nu.length ? `; not updated: ${nu.map((x) => code(x.file)).join(', ')}` : ''}`);
    if (s.derived.length) out.push(`  - derived schemas: ${s.derived.map((x) => code(x.file)).join(', ')}${du.length ? `; derived, not updated: ${du.map((x) => code(x.file)).join(', ')}` : ''}`);
  }
  return out.join('\n');
}

function partitionBlock(p: CopyPartition, label: string, diffs: boolean): string[] {
  const out = [`- ${label} in ${plural(p.members.length, 'member')}: ${p.members.map((m) => code(m.operationId ?? m.file)).join(', ')}`];
  if (diffs) out.push('', mdFencedBlock(p.diff, 'diff'), '');
  return out;
}

function groupSection(r: ReviewReport, lvl: Level): string {
  if (!r.copyGroups.length) return '';
  const out = ['### Copy groups and template parts', ''];
  for (const g of r.copyGroups as CopyGroupItem[]) {
    const changed = (g.identical ? 1 : 0) + g.variants.length;
    out.push('<details>', `<summary>${g.kind === 'copy' ? 'Copy group' : 'Template part'}: ${plural(changed, 'distinct change')}, ${plural(g.notUpdated.length, 'member')} not updated</summary>`, '');
    out.push(`${g.kind === 'copy' ? 'Origin' : 'Part'} ${code(g.key)}`, '');
    if (g.identical) out.push(...partitionBlock(g.identical, g.variants.length ? 'Most common change' : 'Identical change', lvl.groupDiffs));
    for (const v of g.variants) out.push(...partitionBlock(v, 'Different change', lvl.groupDiffs));
    if (g.notUpdated.length) out.push(`- not updated: ${g.notUpdated.map((m) => code(m.operationId ?? m.file)).join(', ')}`);
    if (g.derivedNotUpdated.length) out.push(`- derived, not updated: ${g.derivedNotUpdated.map((m) => code(m.file)).join(', ')}`);
    if (g.derivedUpdated.length) out.push(`- derived, updated: ${g.derivedUpdated.map((m) => code(m.file)).join(', ')}`);
    out.push('', '</details>');
  }
  return out.join('\n');
}

function opLine(o: OperationItem): string {
  return `- ${code(o.operationId)}${o.route ? ` ${code(o.route)}` : ''}: ${o.status}, ${o.class}, ${plural(o.changes.length, 'change')}${o.file ? ` at ${code(`${o.file}:${o.line ?? 1}`)}` : ''}${o.copyGroups.length ? ` (see ${plural(o.copyGroups.length, 'copy group')})` : ''}`;
}

function opsSection(r: ReviewReport, lvl: Level): string {
  if (!r.operations.length) return '';
  const out = ['### Per operation', ''];
  if (lvl.perOp === 'count') {
    out.push(`${plural(r.operations.length, 'operation')} with changes; details omitted from this comment (see the complete report).`);
    return out.join('\n');
  }
  out.push('<details>', `<summary>${plural(r.operations.length, 'operation')}</summary>`, '');
  for (const o of r.operations) {
    out.push(opLine(o));
    if (lvl.perOp === 'full') for (const ch of o.changes) out.push(`  - ${code(ch.text)}`);
  }
  out.push('', '</details>');
  return out.join('\n');
}

function renamesSection(r: ReviewReport, lvl: Level): string {
  if (!r.renames.length) return '';
  const out = ['### Renames and moves', ''];
  if (lvl.optional === 'count') { out.push(plural(r.renames.length, 'rename')); return out.join('\n'); }
  for (const x of r.renames) out.push(`- ${x.kind} ${code(x.from)} → ${code(x.to)}${x.breakingForGeneratedClients ? ' (breaking for generated clients)' : x.nameChanged ? '' : ' (move, no API change)'}`);
  return out.join('\n');
}

function decisionsSection(r: ReviewReport): string {
  const d = r.decisions;
  if (!d.merges.length && !d.sync.length) return '';
  const out = ['### Merge and conflict decisions', ''];
  for (const m of d.merges) {
    out.push(`- merge ${code(m.commit.slice(0, 12))} by ${code(m.author)}: ${plural(m.conflicts.length, 'resolved conflict')}, ${plural(m.auto.length, 'automatic decision')}`);
    for (const c of m.conflicts) out.push(`  - ${c.groupId ? `group ${code(c.groupId)} (${plural(c.members?.length ?? 0, 'member')})` : code(c.id)} ${c.rule} ${code(`${c.file} ${c.identityPath}`)}: took ${c.take}, decided by ${code(c.by)}${c.byTrailer ? '' : ' (commit author)'}`);
    for (const a of m.auto) out.push(`  - automatic ${a.rule} ${code(`${a.file} ${a.identityPath}`)}${a.detail ? ` (${code(a.detail)})` : ''}`);
    for (const s of m.skipped) out.push(`  - not replayed: ${code(s.file)} (${code(s.reason)})`);
  }
  for (const s of d.sync) {
    out.push(`- sync ${code(s.commit.slice(0, 12))}: ${plural(s.decisions.length, 'decision')}`);
    for (const x of s.decisions) out.push(`  - ${code(x.conflictId)} took ${code(x.take)}, decided by ${code(x.by)}`);
  }
  return out.join('\n');
}

function checkSection(r: ReviewReport, lvl: Level): string {
  const c = r.checkStatus;
  if (c.engine === 'skipped') return '';
  const out = ['### Check status', '', `${plural(c.newFindings.length, 'new finding')}, ${plural(c.resolvedFindings.length, 'resolved finding')}.`];
  if (lvl.optional === 'count') return out.join('\n');
  for (const f of c.newFindings.slice(0, 50)) out.push(`- new ${f.rule} (${f.level}) ${code(f.file ?? '')}: ${code(f.text)}`);
  for (const f of c.resolvedFindings.slice(0, 50)) out.push(`- resolved ${f.rule} ${code(f.file ?? '')}`);
  return out.join('\n');
}

function unclassifiedSection(r: ReviewReport, lvl: Level): string {
  if (!r.unclassified.length) return '';
  const out = ['### Unclassified changes', '', `**Warning:** ${plural(r.unclassified.length, 'change')} could not be assigned to a section.`];
  if (lvl.optional === 'count') return out.join('\n');
  for (const e of r.unclassified.slice(0, 100)) out.push('', `- ${e.kind} ${code(e.file ?? '')} ${code(e.identityPath ?? '')} ${e.action ?? e.status ?? ''}`, '', mdFencedBlock({ before: e.before, after: e.after }, 'json'));
  return out.join('\n');
}

function render(r: ReviewReport, lvl: Level, notice?: string): string {
  const parts = [
    verdictSection(r), policySection(r), upstreamSection(r, lvl), sharedSection(r), groupSection(r, lvl), opsSection(r, lvl),
    renamesSection(r, lvl), decisionsSection(r), checkSection(r, lvl), unclassifiedSection(r, lvl),
  ].filter(Boolean);
  if (notice) parts.push(notice);
  return parts.join('\n\n') + '\n';
}

function truncationNotice(max: number, url?: string): string {
  const link = url && /^https?:\/\/[^\s()<>\[\]`]+$/.test(url) ? `[review.json and review.md](${url})` : 'the `review.json` and `review.md` artifacts of this pipeline';
  return `---\n_This comment was shortened to stay under ${max} characters. The complete report is in ${link}._`;
}

/** Render a review report as Markdown (MR comment), truncated per P-2. */
export function renderReviewMarkdown(r: ReviewReport, o: MarkdownOptions = {}): string {
  const max = o.mdMaxChars ?? r.mdMaxChars ?? DEFAULT_MD_MAX_CHARS;
  const full = render(r, { perOp: 'full', groupDiffs: true, optional: 'full' });
  if (full.length <= max) return full;
  const notice = truncationNotice(max, o.artifactUrl);
  const levels: Level[] = [
    { perOp: 'lines', groupDiffs: true, optional: 'full' },
    { perOp: 'count', groupDiffs: true, optional: 'full' },
    { perOp: 'count', groupDiffs: false, optional: 'full' },
    { perOp: 'count', groupDiffs: false, optional: 'count' },
  ];
  let last = '';
  for (const l of levels) {
    last = render(r, l, notice);
    if (last.length <= max) return last;
  }
  // the kept sections alone are too long: cut at a line boundary and keep the notice
  const budget = Math.max(0, max - notice.length - 64);
  let cut = last.slice(0, budget);
  const nl = cut.lastIndexOf('\n');
  if (nl > 0) cut = cut.slice(0, nl);
  // close an open fence or details block so the rest of the page is not swallowed
  const fences = cut.match(/^~{3,}.*$/gm) ?? [];
  if (fences.length % 2 === 1) cut += '\n' + fences[fences.length - 1]!.replace(/[^~].*$/, '');
  if ((cut.match(/<details>/g) ?? []).length > (cut.match(/<\/details>/g) ?? []).length) cut += '\n\n</details>';
  return `${cut}\n\n${notice}\n`;
}
