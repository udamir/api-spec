/** GitLab Code Quality renderer (a JSON array of issues). */
import { stripControls, untrustedText } from '../sanitize.ts';
import type { Level, Report } from '../types.ts';

const SEVERITY: Readonly<Record<Level, string>> = { E: 'major', N: 'major', W: 'minor', I: 'info' };

export function renderCodeQuality(report: Report): string {
  const issues = report.findings.map((finding) => ({
    description: stripControls(`${finding.rule}: ${finding.message.text}`),
    check_name: finding.rule,
    fingerprint: finding.id,
    severity: SEVERITY[finding.level],
    location: {
      path: untrustedText(finding.location.file ?? '.'),
      lines: { begin: finding.location.range?.startLine ?? 1 },
    },
  }));
  return `${JSON.stringify(issues, null, 2)}\n`;
}
