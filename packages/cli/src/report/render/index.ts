/**
 * Report renderers (AD §11.1): json, text, md, sarif, gitlab-codequality. Renderers never add information: the JSON
 * report is the source of truth. Only the CLI depends on renderers.
 */
import type { RuleRegistry } from '../registry.ts';
import type { Report } from '../types.ts';
import { renderCodeQuality } from './codequality.ts';
import { renderMarkdown } from './markdown.ts';
import { renderSarif } from './sarif.ts';
import { renderText } from './text.ts';

export const REPORT_FORMATS = ['json', 'text', 'md', 'sarif', 'gitlab-codequality'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export function isReportFormat(value: string): value is ReportFormat {
  return REPORT_FORMATS.some((format) => format === value);
}

export function renderJson(report: Report): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

const RENDERERS: Readonly<Record<ReportFormat, (report: Report, rules?: RuleRegistry) => string>> = {
  json: renderJson,
  text: renderText,
  md: renderMarkdown,
  sarif: renderSarif,
  'gitlab-codequality': renderCodeQuality,
};

/** Renders a report; `rules` adds rule metadata where the format has room for it (SARIF). */
export function renderReport(report: Report, format: ReportFormat, rules?: RuleRegistry): string {
  return RENDERERS[format](report, rules);
}

export { MD_COLLAPSE_AFTER, renderMarkdown } from './markdown.ts';
export { renderCodeQuality } from './codequality.ts';
export { renderSarif } from './sarif.ts';
export { renderText } from './text.ts';
