/**
 * Requirements stages declare (`Stage.needs`). A requirement names the earlier findings that make a stage's input
 * unreliable: the assembled document needs every tree file parsed and unwrapped and every reference resolved.
 */
import type { Finding } from '../report/index.ts';
import type { Requirement } from './types.ts';

const PARSE_RULES: ReadonlySet<string> = new Set(['IN-001', 'IN-002', 'IN-003', 'IN-004']);
const REFERENCE_RULES: ReadonlySet<string> = new Set(['RF-001', 'RF-002']);
const BROKEN_FORMS: ReadonlySet<string> = new Set(['components-pointer', 'same-file', 'plain-name', 'malformed']);

function breaksParse(finding: Finding): boolean {
  return PARSE_RULES.has(finding.rule) || (finding.rule === 'RV-002' && finding.message.template === 'not-versioned');
}

function breaksReference(finding: Finding): boolean {
  return REFERENCE_RULES.has(finding.rule) || (finding.rule === 'RF-004' && BROKEN_FORMS.has(finding.message.template));
}

/** Every tree file parsed (no IN-001..IN-004) and every model file unwrapped (no RV-002 `not-versioned`). */
export const PARSED_TREE: Requirement = {
  id: 'parsed-tree',
  blockers: (findings) => findings.filter(breaksParse),
};

/** Every reference resolves to a node of a tree file (no RF-001, RF-002, or RF-004 form that breaks resolution). */
export const RESOLVED_REFERENCES: Requirement = {
  id: 'resolved-references',
  blockers: (findings) => findings.filter(breaksReference),
};
