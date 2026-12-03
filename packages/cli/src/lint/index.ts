/** The check pipeline, its stages and rules, and the fix planner (AD §11). */
export { BY_REDOCLY_ID, ENGINE_MAP, ENGINE_RULES, type EngineRule } from './engineRules.ts';
export { endpointContext, originLocation, rangeIn, treeFinding } from './finding.ts';
export { exampleUses, fieldsWithoutExample, type ExampleUse, type FieldAt, type UncoveredField } from './examples.ts';
export { wrongLayer, type NodeAt } from './layers.ts';
export { planFixes, withRemediation, type FixOptions } from './fix.ts';
export { CHECK_CACHE_DIR, NO_CACHE, cacheKey, cached, fileCheckCache, type CheckCache } from './cache.ts';
export { changeGroup } from './changes.ts';
export { runCheck } from './pipeline.ts';
export { applyPolicy, type PolicyInput, type PolicyResult } from './policy.ts';
export { engineErrors, lintAssembled, type EngineError, type EngineProblem } from './redocly.ts';
export { PARSED_TREE, RESOLVED_REFERENCES } from './requirements.ts';
export { CONFIGURABLE, LINT_RULES } from './rules.ts';
export { inScope, type ScopeInput } from './scope.ts';
export {
  COMPOSITION_STAGE,
  COPIES_STAGE,
  DEFAULT_STAGES,
  ENGINE_STAGE,
  HISTORY_STAGE,
  MIGRATION_FILES_STAGE,
  MIGRATION_RULES_STAGE,
  NAMES_STAGE,
  PARSE_STAGE,
  PROJECTIONS_STAGE,
  RECORDED_CHANGES_STAGE,
  REFERENCES_STAGE,
  SCHEMAS_STAGE,
  SHARING_STAGE,
  TYPE_FILES_STAGE,
  VALUES_STAGE,
  VERSIONS_STAGE,
  withStages,
} from './stages/index.ts';
export { documentRef, documentValidator, type DocumentValidator, type ValueViolation } from './validator.ts';
export type {
  CheckInput,
  CheckResult,
  FixChoice,
  FixKind,
  FixPlan,
  PlannedFix,
  Requirement,
  Stage,
  StageContext,
  StageOutcome,
  StageReport,
  StageState,
  TreeEdit,
} from './types.ts';
