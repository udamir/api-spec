/** Plain-text renderer (default on a terminal). Untrusted values are stripped of controls. */
import { stripControls, untrustedText } from '../sanitize.ts';
import { getProp, isJsonArray, isJsonObject, isString } from '../../util/index.ts';
import type { Finding, Location, Report } from '../types.ts';

/**
 * Summary lines a command puts in `data.lines` (an array of strings: API content, so untrusted), shown under the
 * header by the text and Markdown renderers.
 */
export function dataLines(report: Report): string[] {
  const data = report.data;
  const lines = data !== undefined && isJsonObject(data) ? getProp(data, 'lines') : undefined;
  return lines !== undefined && isJsonArray(lines) ? lines.filter((line) => isString(line)) : [];
}

function where(location: Location): string {
  if (location.file === undefined) return '(no file)';
  const range = location.range === undefined ? '' : `:${location.range.startLine}:${location.range.startColumn}`;
  const pointer =
    location.pointer === undefined || location.pointer === '' ? '' : ` ${untrustedText(location.pointer)}`;
  return `${untrustedText(location.file)}${range}${pointer}`;
}

function findingLines(finding: Finding): string[] {
  const lines = [
    `${finding.level} ${finding.rule} ${where(finding.location)}`,
    `  ${stripControls(finding.message.text)}`,
  ];
  if (finding.actual !== undefined) lines.push(`  actual: ${untrustedText(finding.actual)}`);
  if (finding.expected !== undefined) lines.push(`  expected: ${untrustedText(finding.expected)}`);
  for (const related of finding.related ?? []) lines.push(`  ${stripControls(related.role)}: ${where(related)}`);
  lines.push(`  fix (${finding.remediation.fixability}): ${stripControls(finding.remediation.action)}`);
  if (finding.remediation.command !== undefined) lines.push(`  run: ${untrustedText(finding.remediation.command)}`);
  return lines;
}

function headerLines(report: Report): string[] {
  const lines = [
    `aspec ${stripControls(report.command)}: ${report.status} (exit ${report.exit.code}, ${report.exit.condition})`,
  ];
  if (report.referenceDate !== undefined) {
    lines.push(`reference date: ${stripControls(report.referenceDate.date)} (${report.referenceDate.source})`);
  }
  return lines;
}

function footerLines(report: Report): string[] {
  const { byLevel, total } = report.counts;
  const lines = [`findings: ${total} (E ${byLevel.E}, N ${byLevel.N}, W ${byLevel.W}, I ${byLevel.I})`];
  const truncated = report.summary.truncated;
  if (truncated !== undefined) lines.push(`showing ${truncated.shown} of ${truncated.total} findings`);
  for (const entry of report.coverage.filter((c) => c.state !== 'completed')) {
    const reason = entry.reason === undefined ? '' : `: ${stripControls(entry.reason)}`;
    lines.push(`coverage ${stripControls(entry.stage)}: ${entry.state}${reason}`);
  }
  return lines;
}

export function renderText(report: Report): string {
  const summary = dataLines(report).map((line) => untrustedText(line));
  return (
    [...headerLines(report), ...summary, ...report.findings.flatMap(findingLines), ...footerLines(report)].join('\n') +
    '\n'
  );
}
