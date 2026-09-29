/**
 * Renderers (DD §6.11.5): json, text, md, sarif, gitlab-codequality.
 * Renderers never add information; the JSON report is the source of truth.
 */
import type { Report } from './envelope.ts';
import type { Finding } from './types.ts';
import { mdEscape, mdFencedBlock, mdInlineCode, stripControls, untrustedText } from './sanitize.ts';

export type ReportFormat = 'json' | 'text' | 'md' | 'sarif' | 'gitlab-codequality';
export const REPORT_FORMATS: ReportFormat[] = ['json', 'text', 'md', 'sarif', 'gitlab-codequality'];

export interface RuleInfo { id: string; title: string; level: string }

export interface RenderOptions {
  /** rule metadata for SARIF tool.driver.rules */
  rules?: RuleInfo[];
  /** md: collapse the finding list when longer than this */
  mdCollapseAfter?: number;
}

export function render(report: Report, format: ReportFormat, opts: RenderOptions = {}): string {
  switch (format) {
    case 'json': return renderJson(report);
    case 'text': return renderText(report);
    case 'md': return renderMarkdown(report, opts);
    case 'sarif': return JSON.stringify(renderSarif(report, opts), null, 2) + '\n';
    case 'gitlab-codequality': return JSON.stringify(renderCodeQuality(report), null, 2) + '\n';
  }
}

export function renderJson(report: Report): string {
  return JSON.stringify(report, null, 2) + '\n';
}

function where(f: Finding): string {
  if (!f.location.file) return '(location unknown)';
  const line = f.location.range ? `:${f.location.range.startLine}` : '';
  return `${untrustedText(f.location.file)}${line}`;
}

export function renderText(r: Report): string {
  const out: string[] = [];
  out.push(`apicli ${stripControls(r.command)}: ${r.status} (exit ${r.exitCode}, ${r.exitReason})`);
  out.push(`findings: ${r.counts.total} (E ${r.counts.byLevel.E}, N ${r.counts.byLevel.N}, W ${r.counts.byLevel.W}, I ${r.counts.byLevel.I})`);
  if (r.asOf) out.push(`reference date: ${stripControls(r.asOf.date)} (${r.asOf.source})`);
  for (const f of r.findings) {
    out.push(`${f.level} ${f.rule} ${where(f)}${f.location.pointer ? ' ' + untrustedText(f.location.pointer) : ''}`);
    out.push(`  ${stripControls(f.message.text)}`);
    if (f.actual !== undefined) out.push(`  actual: ${untrustedText(f.actual)}`);
    if (f.expected !== undefined) out.push(`  expected: ${untrustedText(f.expected)}`);
    out.push(`  fix (${f.remediation.fixability}): ${stripControls(f.remediation.action)}`);
    if (f.remediation.command) out.push(`  run: ${untrustedText(f.remediation.command)}`);
  }
  if (r.summary.truncated) out.push(`(showing ${r.summary.truncated.shown} of ${r.summary.truncated.total} findings)`);
  for (const c of r.coverage) if (c.state !== 'completed') out.push(`coverage ${c.rule}: ${c.state}${c.reason ? ' — ' + stripControls(c.reason) : ''}`);
  return out.join('\n') + '\n';
}

export function renderMarkdown(r: Report, opts: RenderOptions = {}): string {
  const out: string[] = [];
  out.push(`### apicli ${mdEscape(r.command)}: ${mdEscape(r.status)}`);
  out.push('');
  out.push(`${r.counts.total} findings: E ${r.counts.byLevel.E}, N ${r.counts.byLevel.N}, W ${r.counts.byLevel.W}, I ${r.counts.byLevel.I}. Exit ${r.exitCode} (${mdEscape(r.exitReason)}).`);
  out.push('');
  const lines: string[] = [];
  for (const f of r.findings) {
    const loc = f.location.file ? `${mdInlineCode(f.location.file)}${f.location.range ? ` line ${f.location.range.startLine}` : ''}` : 'location unknown';
    lines.push(`- **${f.level}** ${mdEscape(f.rule)} ${loc}: ${mdEscape(f.message.text)} Fix (${mdEscape(f.remediation.fixability)}): ${mdEscape(f.remediation.action)}`);
    if (f.location.pointer) lines.push(`  - pointer ${mdInlineCode(f.location.pointer)}`);
    if (f.context?.operationId) lines.push(`  - operation ${mdInlineCode(f.context.operationId)}${f.context.direction ? ` (${mdEscape(f.context.direction)})` : ''}`);
    for (const [label, v] of [['actual', f.actual], ['expected', f.expected]] as const) {
      if (v === undefined) continue;
      const s = typeof v === 'string' ? v : JSON.stringify(v);
      if (s.includes('\n') || s.length > 80) lines.push(`  - ${label}:\n\n${mdFencedBlock(v).split('\n').map((l) => '    ' + l).join('\n')}\n`);
      else lines.push(`  - ${label} ${mdInlineCode(v)}`);
    }
  }
  const collapse = opts.mdCollapseAfter ?? 20;
  if (lines.length && r.findings.length > collapse) {
    out.push('<details><summary>Findings</summary>');
    out.push('');
    out.push(...lines);
    out.push('');
    out.push('</details>');
  } else out.push(...lines);
  if (r.summary.truncated) { out.push(''); out.push(`Showing ${r.summary.truncated.shown} of ${r.summary.truncated.total} findings.`); }
  return out.join('\n') + '\n';
}

const SARIF_LEVEL: Record<string, string> = { E: 'error', N: 'error', W: 'warning', I: 'note' };

export function renderSarif(r: Report, opts: RenderOptions = {}): Record<string, unknown> {
  const ruleIds = [...new Set([...(opts.rules ?? []).map((x) => x.id), ...r.findings.map((f) => f.rule)])].sort();
  const info = new Map((opts.rules ?? []).map((x) => [x.id, x]));
  const loc = (file: string, range?: Finding['location']['range']) => ({
    physicalLocation: {
      artifactLocation: { uri: untrustedText(file) },
      ...(range ? { region: { startLine: range.startLine, startColumn: range.startCol, endLine: range.endLine, endColumn: Math.max(1, range.endCol) } } : {}),
    },
  });
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'apicli', version: r.apicliVersion, rules: ruleIds.map((id) => ({ id, shortDescription: { text: stripControls(info.get(id)?.title ?? id) }, helpUri: undefined, properties: { docs: `apicli rules ${id}` } })) } },
      results: r.findings.map((f) => ({
        ruleId: f.rule,
        level: SARIF_LEVEL[f.level],
        message: { text: stripControls(f.message.text) },
        locations: f.location.file ? [loc(f.location.file, f.location.range)] : [],
        ...(f.related?.length ? { relatedLocations: f.related.filter((x) => x.file).map((x, i) => ({ id: i, ...loc(x.file!, x.range), message: { text: stripControls(x.role) } })) } : {}),
        partialFingerprints: { 'apispectree/v1': f.id },
        properties: {
          fixability: f.remediation.fixability,
          ...(f.actual !== undefined ? { actual: untrustedText(f.actual) } : {}),
          ...(f.expected !== undefined ? { expected: untrustedText(f.expected) } : {}),
        },
      })),
    }],
  };
}

const CQ_SEVERITY: Record<string, string> = { E: 'major', N: 'major', W: 'minor', I: 'info' };

export function renderCodeQuality(r: Report): Record<string, unknown>[] {
  return r.findings.map((f) => ({
    description: stripControls(`${f.rule}: ${f.message.text}`),
    check_name: f.rule,
    fingerprint: f.id,
    severity: CQ_SEVERITY[f.level]!,
    location: { path: untrustedText(f.location.file ?? '.'), lines: { begin: f.location.range?.startLine ?? 1 } },
  }));
}
