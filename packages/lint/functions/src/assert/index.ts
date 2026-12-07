// `@api-spec/lint-functions/assert`: the declarative assertion engine of design 04 §4.2. Check objects (`when`/`then`
// items) compile to native checks of model nodes; declarative rules compile to native rules of the IR. The loader's
// `fast-lint.yaml` front end, and converters of other tools' declarative rules (Redocly's configurable rules), build on
// it. A separate entry point, so the startup path of Spectral rulesets does not load it.

export { compileCheck, failuresOf, passes, type CheckOptions } from "./compile.ts"
export { declarativeRule, type DeclarativeRuleDefinition } from "./rule.ts"
export { matchPattern, mergeTrees, parsePattern, patternTree, type Match, type Pattern } from "./patterns.ts"
export { fieldPath, propertyPath } from "./subject.ts"
export {
  AssertionDefinitionError,
  type Assertion,
  type Check,
  type CheckEnv,
  type Failure,
  type RunState,
  type Subject,
} from "./types.ts"
export {
  ASSERTIONS,
  CANONICAL_KINDS,
  CANONICAL_PROPERTIES,
  CASINGS,
  FAMILIES,
  FAMILY_FORMATS,
  FORMAT_KINDS,
  FORMATS,
  MEMBER_ASSERTIONS,
  PATH_FAMILIES,
  PLACE_ASSERTIONS,
  PRESENCE_ASSERTIONS,
  REFERENCE_STATES,
  STRING_FORMATS,
  SUBJECT_KEYS,
  UNIQUE_SCOPES,
  VALUE_ASSERTIONS,
  type AssertionKeyword,
  type CanonicalProperty,
} from "./vocabulary.ts"
export {
  applyAssertions as redoclyApplyAssertions,
  getAssertsToApply as redoclyAssertsToApply,
  keyPredicates as redoclyKeyPredicates,
  RedoclyAssertionError,
  runAssertion as redoclyRunAssertion,
  type CustomAssertions,
} from "./redocly/apply.ts"
export {
  asserts as REDOCLY_ASSERTS,
  buildAssertCustomFunction as redoclyCustomFunction,
  type CustomFunction as RedoclyCustomFunction,
} from "./redocly/asserts.ts"
export { Location as RedoclyLocation, type LocationSource as RedoclyLocationSource } from "./redocly/location.ts"
export {
  positionOf as redoclyTypePosition,
  TYPE_TABLES as REDOCLY_TYPES,
  type RedoclyVersion,
} from "./redocly/positions.ts"
export {
  redoclyRule,
  redoclySource,
  type RedoclySource,
  VERSION_FORMATS as REDOCLY_VERSION_FORMATS,
  type RedoclyRuleCompilation,
  type RedoclyRuleInput,
} from "./redocly/rule.ts"
export type {
  AssertionContext as RedoclyAssertionContext,
  AssertResult as RedoclyAssertResult,
} from "./redocly/types.ts"
export { getIntersectionLength as redoclyIntersectionLength, isOrdered as redoclyIsOrdered } from "./redocly/utils.ts"
