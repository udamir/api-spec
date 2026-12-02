/** The global `--report <fmt>[=<file>],…` option (AD §11.1, MCD §4). */
import { isReportFormat, type ReportFormat } from '../report/render/index.ts';
import { AspecError } from '../util/index.ts';

export interface ReportTarget {
  readonly format: ReportFormat;
  /** Output file (relative to the process working directory); standard output when absent */
  readonly file?: string;
}

function configError(template: string, actual: string): AspecError {
  return new AspecError('config', { rule: 'IN-006', template, actual });
}

function parseTarget(part: string): ReportTarget {
  const separator = part.indexOf('=');
  const format = separator < 0 ? part : part.slice(0, separator);
  const file = separator < 0 ? undefined : part.slice(separator + 1);
  if (!isReportFormat(format)) throw configError('unknown-format', format);
  if (file === '') throw configError('invalid-option', part);
  return file === undefined ? { format } : { format, file };
}

/** Parses the option; at most one target may go to standard output. Throws IN-006 (exit 2). */
export function parseReportTargets(spec: string): readonly ReportTarget[] {
  const targets = spec.split(',').map((part) => parseTarget(part.trim()));
  if (targets.filter((target) => target.file === undefined).length > 1) throw configError('report-targets', spec);
  return targets;
}
