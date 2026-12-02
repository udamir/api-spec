/** SARIF 2.1.0 renderer for code-scanning integrations. Messages are templates; untrusted values are stripped. */
import { optional, type JsonObject } from '../../util/index.ts';
import type { RuleRegistry } from '../registry.ts';
import { stripControls, untrustedText } from '../sanitize.ts';
import type { Finding, Level, Report, SourceRange } from '../types.ts';

const SARIF_LEVEL: Readonly<Record<Level, string>> = { E: 'error', N: 'error', W: 'warning', I: 'note' };

function physicalLocation(file: string, range: SourceRange | undefined): JsonObject {
  const region =
    range === undefined
      ? undefined
      : {
          startLine: range.startLine,
          startColumn: range.startColumn,
          endLine: range.endLine,
          endColumn: range.endColumn,
        };
  return {
    physicalLocation: {
      artifactLocation: { uri: untrustedText(file) },
      ...optional('region', region),
    },
  };
}

function result(finding: Finding): JsonObject {
  const related = (finding.related ?? []).flatMap((location) =>
    location.file === undefined
      ? []
      : [{ ...physicalLocation(location.file, location.range), message: { text: stripControls(location.role) } }],
  );
  return {
    ruleId: finding.rule,
    level: SARIF_LEVEL[finding.level],
    message: { text: stripControls(finding.message.text) },
    locations:
      finding.location.file === undefined ? [] : [physicalLocation(finding.location.file, finding.location.range)],
    ...(related.length > 0 ? { relatedLocations: related.map((location, id) => ({ id, ...location })) } : {}),
    partialFingerprints: { 'aspec/v1': finding.id },
    properties: {
      fixability: finding.remediation.fixability,
      ...optional('actual', finding.actual === undefined ? undefined : untrustedText(finding.actual)),
      ...optional('expected', finding.expected === undefined ? undefined : untrustedText(finding.expected)),
    },
  };
}

function driverRules(report: Report, rules: RuleRegistry | undefined): JsonObject[] {
  const ids = [...new Set(report.findings.map((finding) => finding.rule))].sort();
  return ids.map((id) => {
    const rule = rules?.get(id);
    return {
      id,
      name: rule?.title ?? id,
      shortDescription: { text: stripControls(rule?.description ?? id) },
      helpUri: `aspec:rules/${id}`,
    };
  });
}

export function renderSarif(report: Report, rules?: RuleRegistry): string {
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: { driver: { name: 'aspec', version: report.aspecVersion, rules: driverRules(report, rules) } },
        results: report.findings.map(result),
      },
    ],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}
