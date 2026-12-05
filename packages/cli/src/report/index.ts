export {
  buildReport,
  countFindings,
  globMatch,
  sortFindings,
  type ReportFilter,
  type ReportInput,
} from './envelope.ts';
export { EXIT_PRECEDENCE, deriveExit, selectExit, type ExitInput } from './exit.ts';
export {
  CORE_REGISTRY,
  createFinding,
  findingFromError,
  fingerprint,
  formatTemplate,
  internalFinding,
  type FindingInput,
} from './finding.ts';
export { CORE_RULES } from './messages.ts';
export {
  createRuleRegistry,
  defineExternalRule,
  defineRule,
  isExternalRuleId,
  type ExternalRuleSpec,
  type RuleDef,
  type RuleRegistry,
  type RuleSpec,
} from './registry.ts';
export { mdEscape, mdFencedBlock, mdInlineCode, stripControls, untrustedText } from './sanitize.ts';
export { REPORT_SCHEMA } from './schema.ts';
export { ASPEC_VERSION, REPORT_SCHEMA_VERSION } from './version.ts';
export type {
  ApiContext,
  ChangeRef,
  Counts,
  CoverageEntry,
  CoverageState,
  ExitOutcome,
  Finding,
  FindingMessage,
  Fixability,
  Level,
  LevelCounts,
  Location,
  PlannedOperation,
  ReferenceDate,
  ReferenceDateSource,
  RelatedLocation,
  Remediation,
  RemediationChoice,
  RemediationPatch,
  Report,
  ReportStatus,
  SourceRange,
  Summary,
  Truncation,
} from './types.ts';
