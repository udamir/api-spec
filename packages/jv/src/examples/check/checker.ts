// Validation of one example item on a document validator built from the parameters: the dialect of the version
// (`dialects`, `readJsonSchemaDialect`, 2020-12 when `closed`), the document as written or a 2020-12 view of it (closed
// objects, draft-4 bounds rewritten: an overlay when nothing reads the copy, else a copy), the core parameters, then
// the outcome in the parameters' wording. Each outcome is relative to the item's value (`Outcome`), so a value shared
// by several sites can be validated once and placed at each (validator.ts).

import { fromPointer, isObject, isObjectLike } from "../../core/base.ts"
import { extractDraftVersion } from "../../compile/dialect.ts"
import { DocumentValidator, type DocumentValidatorOptions } from "../../document/validator.ts"
import type { SNode } from "../../compile/node.ts"
import type { MetaValidation } from "../../parameters.ts"
import type { ValidationError, CompileIssue, DialectName } from "../../core/types.ts"
import { graphApiSchemas } from "./graphapi-schemas.ts"
import { isRef, resolveRef, valueAt } from "../json.ts"
import { closedCopy, closedView } from "./closed-objects.ts"
import { scopedMemberProblems } from "./scoped-members.ts"
import type { ExampleItem, ExampleVersion, ResolvedExampleParameters, SchemaPosition } from "../types.ts"
import { MISSING, NO_PROBLEMS, problemsOf, problemWording, type Outcome, type ProblemWording } from "../wording.ts"

export { NO_PROBLEMS, type Outcome }

/** A checker of one document: its validator, the value of an item, the outcome of an item's value on a node. */
export interface Checker {
  readonly validator: DocumentValidator
  /** The value validated for an item (a `$ref` value is its target with `refValues: "resolve"`). */
  valueOf(item: ExampleItem): unknown
  outcome(item: ExampleItem, node: SNode, value: unknown): Outcome
  /** The outcome on a node of another validator of the same document (the site mode switches validators). */
  outcomeOn(target: Target, item: ExampleItem, value: unknown): Outcome
}

/** A schema node on the validator that checks it. */
export interface Target {
  readonly validator: DocumentValidator
  readonly node: SNode
}

/** What a checker is built from. */
export interface CheckerSetup {
  readonly root: unknown
  readonly version: ExampleVersion
  readonly schemas: () => readonly SchemaPosition[]
  readonly parameters: ResolvedExampleParameters
}

type Dialect = Exclude<DialectName, "auto">

/** The dialect `jsonSchemaDialect` names (OpenAPI 3.1 and 3.2), else `fallback`. */
const declaredDialect = (root: unknown, fallback: Dialect): Dialect => {
  const uri = isObject(root) ? root["jsonSchemaDialect"] : undefined
  const name = typeof uri === "string" ? extractDraftVersion(uri) : null
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- extractDraftVersion names only these dialects
  return name === null ? fallback : (name as Dialect)
}

/** The dialect the document's schemas validate in. */
export const dialectOf = ({ root, version, parameters }: CheckerSetup): Dialect => {
  if (parameters.closed) return "draft2020-12"
  const dialect = parameters.dialects[version]
  const declares = parameters.readJsonSchemaDialect && (version === "oas3_1" || version === "oas3_2")
  return declares ? declaredDialect(root, dialect) : dialect
}

/** OpenAPI 2.0/3.0 schemas validated in a later dialect: draft 4's boolean bounds become numbers (derived). */
const draft4Bounds = (version: ExampleVersion, dialect: Dialect): boolean =>
  (version === "oas2" || version === "oas3_0") && dialect !== "draft4"

/** The document the validator reads: the bundle, or a GraphAPI document's types as JSON Schemas. */
const documentOf = ({ root, version }: CheckerSetup): unknown =>
  version === "graphapi1" ? graphApiSchemas(root) : root

/** The core options of the document validator, with the meta-schema check of a site mode's first value. */
export const coreOptions = (
  p: ResolvedExampleParameters,
  metaValidation: MetaValidation,
): DocumentValidatorOptions => ({
  isolatedMetaSchemas: p.isolatedMetaSchemas,
  metaValidation,
  acceptBooleanRoot: p.acceptBooleanRoot,
  duplicateIdError: p.duplicateIdError,
  unicodeRegExp: p.unicodeRegExp,
  ignoreFormats: p.ignoreFormats,
  refSiblings: p.refSiblings,
  cycles: p.cycles,
  missingRefs: p.missingRefs,
  ...(p.multipleOfPrecision === undefined ? {} : { multipleOfPrecision: p.multipleOfPrecision }),
  discriminator: p.discriminator,
  oas2: p.oas2,
  nullableMessage: p.nullableMessage,
  ignoreErrorMessage: p.ignoreErrorMessage,
  ownPropertiesOnly: p.ownPropertiesOnly,
  maxDepth: p.maxDepth,
})

/**
 * The document validator of the parameters: on the document, or on a 2020-12 view of it when objects are closed or
 * draft-4 bounds are rewritten (an overlay without meta-schema check and nullable message, else a copy).
 */
export const validatorOf = (setup: CheckerSetup, metaValidation: MetaValidation): DocumentValidator => {
  const parameters = setup.parameters
  const dialect = dialectOf(setup)
  const options = { ...coreOptions(parameters, metaValidation), dialect }
  const draft4 = draft4Bounds(setup.version, dialect)
  if (!parameters.closed && !draft4) return new DocumentValidator(documentOf(setup), options)
  const copyOptions = { closed: parameters.closed, draft4 }
  if (metaValidation !== "off" || parameters.nullableMessage)
    return new DocumentValidator(closedCopy(documentOf(setup), setup.schemas(), copyOptions), options)
  const view = closedView(documentOf(setup), setup.schemas(), copyOptions)
  return new DocumentValidator(view.document, { ...options, overlay: view.overlay })
}

/** A compile issue that gives no result: the example is not validated (only with `discriminator`). */
const NO_COMPOSITE = "discriminator: requires oneOf or anyOf composite keyword"

/** How an outcome is made from the validator's: the wording, which issues give nothing, the context walk. */
interface Making {
  readonly setup: CheckerSetup
  readonly wording: ProblemWording
  readonly allErrors: boolean
}

/** A compile issue that gives no result: a missing reference ignored, a `discriminator` without `oneOf`/`anyOf`. */
const silent = (making: Making, issue: CompileIssue): boolean => {
  const parameters = making.setup.parameters
  if (issue.missing) return parameters.missingRefs === "ignore"
  return parameters.discriminator && issue.message === NO_COMPOSITE
}

const issueOutcome = (making: Making, issue: CompileIssue): Outcome =>
  silent(making, issue)
    ? NO_PROBLEMS
    : { problems: [{ path: [], message: issue.message, onKey: false }], errored: true }

/** The problems of an invalid value, then (`forbidScopedMembers`) its request/response members. */
const errorsOutcome = (
  making: Making,
  item: ExampleItem,
  errors: readonly ValidationError[],
  value: unknown,
): Outcome => {
  const problems = problemsOf(making.wording, errors, item.at, value)
  if (!making.setup.parameters.forbidScopedMembers) return { problems, errored: false }
  const root = making.setup.root
  const schema = valueAt(root, fromPointer(item.schema))
  return { problems: [...problems, ...scopedMemberProblems(root, schema, value, item.scope)], errored: false }
}

const outcomeWith = (making: Making, { validator, node }: Target, item: ExampleItem, value: unknown): Outcome => {
  if (value === undefined) return MISSING
  const allErrors = making.allErrors || (item.allErrors ?? false)
  const outcome = validator.outcomeOf(node, value, { scope: item.scope, allErrors })
  if (outcome === null)
    return making.setup.parameters.forbidScopedMembers ? errorsOutcome(making, item, [], value) : NO_PROBLEMS
  return Array.isArray(outcome) ? errorsOutcome(making, item, outcome, value) : issueOutcome(making, outcome)
}

/** A `$ref` example value is validated as its target (`refValues: "resolve"`). */
const resolvedValue = (root: unknown, value: unknown): unknown => (isRef(value) ? resolveRef(root, value).value : value)

/** The checker of the parameters (`metaValidation: "firstPerSite"` checks every single item). */
export const checkerOf = (setup: CheckerSetup): Checker => {
  const parameters = setup.parameters
  const meta = parameters.metaValidation === "firstPerSite" ? "every" : parameters.metaValidation
  const validator = validatorOf(setup, meta)
  const making: Making = { setup, wording: problemWording(parameters.wording), allErrors: parameters.allErrors }
  const resolve = parameters.refValues === "resolve"
  return {
    validator,
    valueOf: resolve ? (item) => resolvedValue(setup.root, item.value) : (item) => item.value,
    outcome: (item, node, value) => outcomeWith(making, { validator, node }, item, value),
    outcomeOn: (target, item, value) => outcomeWith(making, target, item, value),
  }
}

/** True when an outcome may be shared by every item with the same key (an object value, results below it). */
export const shareable = (value: unknown): value is object => isObjectLike(value)
