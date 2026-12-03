/**
 * Reports written by `--report json=<file>`: read, checked against the report schema the CLI ships (AD §16.6), and
 * summarized for assertions.
 */
import { readFile } from 'node:fs/promises';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { REPORT_SCHEMA, type Finding, type Level, type Report } from '../../../src/report/index.ts';

const ajv = new Ajv2020({ strict: true, allErrors: true });
ajv.addKeyword('x-untrusted');
const isReport = ajv.compile<Report>(REPORT_SCHEMA);

/** Parses a JSON report and checks it against the report schema; throws with the schema errors otherwise. */
export function parseReport(text: string, source = 'report'): Report {
  const value: unknown = JSON.parse(text);
  if (isReport(value)) return value;
  throw new Error(`${source} does not match the report schema: ${ajv.errorsText(isReport.errors)}`);
}

/** Reads and checks the JSON report a run wrote to `path`. */
export async function readReport(path: string): Promise<Report> {
  return parseReport(await readFile(path, 'utf8'), path);
}

/** `<level> <rule> <file> <pointer>` per finding, in report order: compact assertions on what a run found. */
export function findingLines(report: Report, levels: readonly Level[] = ['E', 'N', 'W', 'I']): string[] {
  return report.findings
    .filter((finding) => levels.includes(finding.level))
    .map(
      (finding) =>
        `${finding.level} ${finding.rule} ${finding.location.file ?? '-'} ${finding.location.pointer ?? '-'}`,
    );
}

/** The findings of some rules. */
export function findingsOf(report: Report, ...rules: string[]): Finding[] {
  return report.findings.filter((finding) => rules.includes(finding.rule));
}
