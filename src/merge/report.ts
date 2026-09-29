/** Conflict report renderers for `apicli merge --report json|md` (HLD §6.5, DD §6.14.9 step 7, M-56). */
import { serializeValue } from '../yaml/serialize.ts';
import { mdEscape, mdFencedBlock, mdInlineCode } from '../report/sanitize.ts';
import type { MergeRunResult } from './tree.ts';
import type { ConflictGroup } from './state.ts';
import type { Conflict, Side } from './types.ts';

export const MERGE_REPORT_SCHEMA = 'apispectree-merge-report/1';

export function mergeReportJson(r: MergeRunResult, opts: { onlyOpen?: boolean } = {}): Record<string, unknown> {
  const conflicts = opts.onlyOpen ? r.conflicts.filter((c) => c.state === 'open') : r.conflicts;
  return {
    schemaVersion: '1',
    schema: MERGE_REPORT_SCHEMA,
    command: 'merge',
    status: r.exitCode === 0 ? 'passed' : 'failed',
    exitCode: r.exitCode,
    exitReason: r.exitReason,
    operation: r.operation ?? null,
    labels: r.labels ?? null,
    conflicts: conflicts.map((c) => ({ ...c, commands: resolveCommands(c) })),
    conflictGroups: r.groups,
    events: r.events,
    findings: r.findings,
    renames: r.renames,
    notes: r.notes,
  };
}

export function resolveCommands(c: Conflict): string[] {
  if (!c.validTakes.length) return [`apicli merge resolve ${c.id} --done`];
  return [...c.validTakes.map((t) => `apicli merge resolve ${c.id} --take ${t}`), `apicli merge resolve ${c.id} --value-file <file>`];
}

const yamlBlock = (v: unknown) => (v === undefined ? '_(absent)_' : mdFencedBlock(serializeValue(v, 'Opaque'), 'yaml'));

/** API context line: operation / schema from the path, then the identity path (all escaped). */
function contextLine(c: Conflict): string {
  const m = /operations\/([^/]+)\/(?:schemas\/([^/]+)\.yaml|operation\.yaml)/.exec(c.file);
  const s = /shared\/([^/]+)\/([^/]+)\.yaml/.exec(c.file);
  const parts: string[] = [];
  if (m) parts.push(`operation ${mdInlineCode(decodeURIComponent(m[1]!))}`, ...(m[2] ? [`schema ${mdInlineCode(decodeURIComponent(m[2]))}`] : []));
  else if (s) parts.push(`shared ${mdEscape(s[1]!)} ${mdInlineCode(decodeURIComponent(s[2]!))}`);
  parts.push(`node ${mdInlineCode(c.identityPath || '(whole file)')}`);
  return parts.join(' → ');
}

function renderConflict(c: Conflict, members?: Conflict[]): string {
  const out: string[] = [];
  const title = members ? `Conflict group ${mdInlineCode(c.groupId!)}` : `Conflict ${mdInlineCode(c.id)}`;
  out.push(`### ${title} — ${mdEscape(c.rule)}`, '');
  out.push(`- API context: ${contextLine(c)}`);
  out.push(`- File: ${mdInlineCode(c.file)}${c.lines ? ` lines ${c.lines.start}–${c.lines.end}` : ''}`);
  if (members) out.push(`- Members: ${members.map((m) => `${mdInlineCode(m.id)} (${mdInlineCode(m.file)})`).join(', ')}`);
  out.push(`- Classification: current ${mdEscape(c.classification.current)}, incoming ${mdEscape(c.classification.incoming)}`);
  if (c.detail) out.push(`- Detail: ${mdInlineCode(c.detail)}`);
  out.push('');
  for (const side of ['base', 'current', 'incoming'] as Side[]) {
    out.push(`**${side}**`, '', yamlBlock(c.values?.[side]), '');
  }
  const id = members ? c.groupId! : c.id;
  const takes = c.validTakes.length ? c.validTakes : [];
  out.push('Reply with one line per decision (or a custom value in a code block):', '');
  if (takes.length) for (const t of takes) out.push(`- ${mdInlineCode(`/apispectree resolve ${id} ${t}`)}`);
  else out.push(`- ${mdInlineCode(`/apispectree resolve ${id} done`)} after editing the tree`);
  out.push('');
  return out.join('\n');
}

/** Markdown conflict report (escalation comment, `merge-check` job). API content only appears inside code spans or fenced blocks. */
export function mergeReportMarkdown(r: MergeRunResult, opts: { onlyOpen?: boolean } = {}): string {
  const conflicts = (opts.onlyOpen ? r.conflicts.filter((c) => c.state === 'open') : r.conflicts);
  const open = conflicts.filter((c) => c.state === 'open');
  const out: string[] = ['## API merge conflicts', ''];
  out.push(`${open.length} open conflict(s)${opts.onlyOpen ? '' : `, ${conflicts.length - open.length} resolved`}. Exit code ${r.exitCode}.`, '');
  const grouped = new Map<string, Conflict[]>();
  for (const c of conflicts) if (c.groupId) grouped.set(c.groupId, [...(grouped.get(c.groupId) ?? []), c]);
  const shown = new Set<string>();
  for (const c of conflicts) {
    if (c.groupId && grouped.get(c.groupId)!.length > 1) {
      if (shown.has(c.groupId)) continue;
      shown.add(c.groupId);
      out.push(renderConflict(c, grouped.get(c.groupId)!));
    } else out.push(renderConflict(c));
  }
  if (!conflicts.length) out.push('No conflicts.', '');
  return out.join('\n');
}

export type { ConflictGroup };
