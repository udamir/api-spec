// `src/rules/assert`: the declarative assertion engine of design 04 §4.2. Check objects (`when`/`then`
// items) compile to native checks of model nodes; declarative rules compile to native rules of the IR. The loader's
// `aspec-lint.yaml` front end builds on it.

export { compileCheck, failuresOf, passes, type CheckOptions } from "./compile.ts"
export { declarativeRule, DIALECT_ERROR, type DeclarativeRuleDefinition } from "./rule.ts"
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
  FORMAT_NAMES,
  FORMATS,
  MEMBER_ASSERTIONS,
  PATH_FAMILIES,
  PLACE_ASSERTIONS,
  PRESENCE_ASSERTIONS,
  REFERENCE_STATES,
  STRING_FORMATS,
  SUBJECT_KEYS,
  UNIQUE_SCOPES,
  unknownFormat,
  VALUE_ASSERTIONS,
  type AssertionKeyword,
  type CanonicalProperty,
} from "./vocabulary.ts"
