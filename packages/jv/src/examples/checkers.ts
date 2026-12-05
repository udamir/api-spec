// Validation of one example item per semantics, on one DocumentValidator per document and mode: natively Spectral's
// `oasExample` verdicts (formats, open objects, `default` included) with aspec lint's wording, Spectral's own wording,
// and Redocly's Ajv fork (closed objects by default, draft 4 bounds, request/response members, Redocly's wording).
// Each checker returns results relative to the item's value (`Outcome`), so a value shared by several sites can be
// validated once and placed at each (validator.ts).

import { fromPointer, isObjectLike } from "../base.ts"
import { DocumentValidator } from "../document.ts"
import type { SNode } from "../node.ts"
import { schemaResults } from "../spectral-results.ts"
import type { DialectName } from "../types.ts"
import { graphApiSchemas } from "./graphapi.ts"
import { isRef, resolveRef, valueAt } from "./json.ts"
import { redoclyCopy, redoclyView } from "./redocly-copy.ts"
import { contextProblems, redoclyProblem, type ExampleProblem } from "./redocly-errors.ts"
import type { ExampleItem, ExampleVersion, SchemaPosition } from "./types.ts"

/** Problems below the item's value; `errored`: the schema does not compile (one problem, its message). */
export interface Outcome {
  readonly problems: readonly ExampleProblem[]
  readonly errored: boolean
}

export const NO_PROBLEMS: Outcome = { problems: [], errored: false }

/** A checker of one document and mode: its validator, the outcome of an item's value on a node. */
export interface Checker {
  readonly validator: DocumentValidator
  /** The value validated for an item (a `$ref` value natively is its target). */
  valueOf(item: ExampleItem): unknown
  outcome(item: ExampleItem, node: SNode, value: unknown): Outcome
}

/** What a checker is built from. */
export interface CheckerSetup {
  readonly root: unknown
  readonly version: ExampleVersion
  readonly closed: boolean
  readonly schemas: () => readonly SchemaPosition[]
}

const DIALECTS: Readonly<Record<ExampleVersion, Exclude<DialectName, "auto">>> = {
  oas2: "draft4",
  oas3_0: "draft4",
  oas3_1: "draft2020-12",
  oas3_2: "draft2020-12",
  async2: "draft7",
  async3: "draft7",
  arazzo1: "draft2020-12",
  graphapi1: "draft2020-12",
}

/** The document the validator reads: the bundle, or a GraphAPI document's types as JSON Schemas. */
const documentOf = ({ root, version }: CheckerSetup): unknown =>
  version === "graphapi1" ? graphApiSchemas(root) : root

/** A `$ref` example value is validated as its target (Spectral's resolved document). */
const resolvedValue = (root: unknown, value: unknown): unknown => (isRef(value) ? resolveRef(root, value).value : value)

const MUST_EXIST: Outcome = {
  problems: [{ path: [], message: '#{{print("property")}}must exist', onKey: false }],
  errored: false,
}

/** Spectral's results (`DocumentValidator.results`) relative to the item's value. */
export const spectralOutcome = (
  validator: DocumentValidator,
  item: ExampleItem,
  node: SNode,
  value: unknown,
): Outcome => {
  if (value === undefined) return MUST_EXIST
  const outcome = validator.check(node, value, { scope: item.scope, allErrors: item.allErrors ?? false })
  if (outcome === null || outcome === "skip") return NO_PROBLEMS
  if (!Array.isArray(outcome))
    return { problems: [{ path: [], message: outcome.message, onKey: false }], errored: true }
  const prefix = item.at.length
  const problems = schemaResults(outcome, item.at, value).map((result) => ({
    path: result.path.slice(prefix),
    message: result.message,
    onKey: false,
  }))
  return { problems, errored: false }
}

/** Spectral's `oasExample` validation; closed objects validate a 2020-12 copy (native `closed`). */
export const spectralChecker = (setup: CheckerSetup): Checker => {
  const open = DIALECTS[setup.version]
  const draft4 = open === "draft4"
  const document = setup.closed
    ? redoclyCopy(documentOf(setup), setup.schemas(), { closed: true, draft4 })
    : documentOf(setup)
  const validator = new DocumentValidator(document, {
    dialect: setup.closed ? "draft2020-12" : open,
    oas2: setup.version === "oas2",
    nullableMessage: draft4,
  })
  return {
    validator,
    valueOf: (item) => resolvedValue(setup.root, item.value),
    outcome: (item, node, value) => spectralOutcome(validator, item, node, value),
  }
}

const NO_COMPOSITE = "discriminator: requires oneOf or anyOf composite keyword"

/** Redocly's outcome: its Ajv fork's errors in its wording, then the request/response context problems. */
const redoclyOutcome = (setup: CheckerSetup, validator: DocumentValidator, item: ExampleItem, node: SNode): Outcome => {
  const value = item.value
  const outcome = validator.check(node, value, { scope: item.scope, allErrors: true })
  if (outcome === "skip") return NO_PROBLEMS
  // Redocly's `validateExample` drops this one compile error of its Ajv fork: the example is not validated
  if (outcome !== null && !Array.isArray(outcome))
    return outcome.message === NO_COMPOSITE
      ? NO_PROBLEMS
      : { problems: [{ path: [], message: outcome.message, onKey: false }], errored: true }
  const errors = (outcome ?? []).map(redoclyProblem)
  const schema = valueAt(setup.root, fromPointer(item.schema))
  return { problems: [...errors, ...contextProblems(setup.root, schema, value, item.scope)], errored: false }
}

/**
 * Redocly's validation: its Ajv fork played on a 2020-12 view of the bundle (`redoclyView`), with its options. The
 * `readOnly`/`writeOnly` walk reads the bundle itself: the view changes no member it reads.
 */
export const redoclyChecker = (setup: CheckerSetup): Checker => {
  const draft4 = setup.version === "oas2" || setup.version === "oas3_0"
  const view = redoclyView(documentOf(setup), setup.schemas(), { closed: setup.closed, draft4 })
  // Redocly's Ajv options: cycles followed in one document, `discriminator: true`, `multipleOfPrecision: 6`
  const validator = new DocumentValidator(view.document, {
    overlay: view.overlay,
    dialect: "draft2020-12",
    metaValidation: false,
    cycles: "follow",
    discriminator: true,
    multipleOfPrecision: 6,
  })
  return {
    validator,
    valueOf: (item) => item.value,
    outcome: (item, node) => redoclyOutcome(setup, validator, item, node),
  }
}

/** True when an outcome may be shared by every item with the same key (an object value, results below it). */
export const shareable = (value: unknown): value is object => isObjectLike(value)
