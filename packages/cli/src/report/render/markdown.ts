/**
 * Markdown renderer for MR comments. API content appears only in code spans or fenced blocks; CLI-authored text is
 * escaped so nothing forms a mention, a reference, HTML or a link (AD §16.6).
 */
import type { Json } from '../../util/index.ts';
import { mdEscape, mdFencedBlock, mdInlineCode } from '../sanitize.ts';
import type { Finding, Location, Report } from '../types.ts';
import { dataLines } from './text.ts';

/** Above this many findings the list is collapsed in a `<details>` block. */
export const MD_COLLAPSE_AFTER = 20;
const INLINE_LIMIT = 80;

function where(location: Location): string {
  if (location.file === undefined) return 'no file';
  const line = location.range === undefined ? '' : ` line ${location.range.startLine}`;
  return `${mdInlineCode(location.file)}${line}`;
}

function valueLines(label: string, value: Json | undefined): string[] {
  if (value === undefined) return [];
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (!text.includes('\n') && text.length <= INLINE_LIMIT) return [`  - ${label} ${mdInlineCode(value)}`];
  const block = mdFencedBlock(value)
    .split('\n')
    .map((line) => `    ${line}`);
  return [`  - ${label}:`, '', ...block, ''];
}

function findingLines(finding: Finding): string[] {
  const { remediation } = finding;
  const lines = [
    `- **${finding.level}** ${mdEscape(finding.rule)} ${where(finding.location)}: ${mdEscape(finding.message.text)} Fix (${remediation.fixability}): ${mdEscape(remediation.action)}`,
  ];
  if (finding.location.pointer !== undefined) lines.push(`  - pointer ${mdInlineCode(finding.location.pointer)}`);
  if (finding.context?.endpoint !== undefined) lines.push(`  - endpoint ${mdInlineCode(finding.context.endpoint)}`);
  lines.push(...valueLines('actual', finding.actual), ...valueLines('expected', finding.expected));
  if (remediation.command !== undefined) lines.push(`  - run ${mdInlineCode(remediation.command)}`);
  return lines;
}

function wrapFindings(report: Report, lines: readonly string[]): string[] {
  if (report.findings.length <= MD_COLLAPSE_AFTER) return [...lines];
  return ['<details><summary>Findings</summary>', '', ...lines, '', '</details>'];
}

export function renderMarkdown(report: Report): string {
  const { byLevel, total } = report.counts;
  const out = [
    `### aspec ${mdEscape(report.command)}: ${report.status}`,
    '',
    `${total} findings: E ${byLevel.E}, N ${byLevel.N}, W ${byLevel.W}, I ${byLevel.I}. Exit ${report.exit.code} (${report.exit.condition}).`,
  ];
  const summary = dataLines(report);
  if (summary.length > 0) out.push('', mdFencedBlock(summary.join('\n')));
  const lines = report.findings.flatMap(findingLines);
  if (lines.length > 0) out.push('', ...wrapFindings(report, lines));
  const truncated = report.summary.truncated;
  if (truncated !== undefined) out.push('', `Showing ${truncated.shown} of ${truncated.total} findings.`);
  return out.join('\n') + '\n';
}
