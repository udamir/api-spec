// `@fast-lint/functions/assert`: the declarative assertion engine of design 04 §4.2. Check objects (`when`/`then`
// items) compile to native checks of model nodes; declarative rules compile to native rules of the IR. The loader's
// `fast-lint.yaml` front end, and converters of other tools' declarative rules (Redocly's configurable rules), build on
// it. A separate entry point, so the startup path of Spectral rulesets does not load it.

export { compileCheck, failuresOf, passes, type CheckOptions } from "./compile.ts"
export { declarativeRule, type DeclarativeRuleDefinition } from "./rule.ts"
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
  PRESENCE_ASSERTIONS,
  REFERENCE_STATES,
  STRING_FORMATS,
  SUBJECT_KEYS,
  UNIQUE_SCOPES,
  VALUE_ASSERTIONS,
  type AssertionKeyword,
  type CanonicalProperty,
} from "./vocabulary.ts"
