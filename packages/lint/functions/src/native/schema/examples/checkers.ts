// Validation of example values for the example rules, one validator per document and mode: natively Spectral's
// `oasExample` semantics (formats, open objects, `default` included) with fast-lint's wording, for the Redocly profile its Ajv
// fork's (closed objects by default, draft 4 bounds, request/response members, Redocly's wording).

import { fromPointer, isObject, type JsonPath, type ModelNode, type Suggestion } from "@fast-lint/core"
import { isRef, resolveRef, valueAt } from "../resolve.ts"
import { DocumentValidator, type Scope } from "@fast-lint/validator"
import type { SpecVersion } from "../sites.ts"
import { redoclyCopy, redoclyView } from "./redocly-copy.ts"
import { nativeExampleMessage } from "./native-wording.ts"
import { contextProblems, redoclyProblem, type ExampleProblem } from "./redocly-errors.ts"

/** One value to validate: the pointer of its schema in the bundle, the value, where it is, the API side. */
export interface ExampleItem {
  readonly schema: string
  readonly value: unknown
  readonly path: JsonPath
  readonly scope: Scope
  /** Validate with every error (Spectral's AsyncAPI functions), else Spectral's `oasExample` setting. */
  readonly allErrors: boolean
  /** Where Redocly reports a schema its Ajv cannot compile (default: the schema). */
  readonly erroredAt?: JsonPath
}

/** A problem at a document path. */
export interface Placed {
  readonly path: JsonPath
  readonly message: string
  readonly onKey: boolean
  readonly suggest?: readonly Suggestion[]
}

export type Checker = (item: ExampleItem) => Placed[]

const cache = new WeakMap<object, Map<string, Checker>>()

/** A checker for the document, built once per document and key. */
export const checkerFor = (root: unknown, key: string, build: () => Checker): Checker => {
  if (!isObject(root)) return () => []
  const byKey = cache.get(root) ?? new Map<string, Checker>()
  cache.set(root, byKey)
  let checker = byKey.get(key)
  if (checker === undefined) {
    checker = build()
    byKey.set(key, checker)
  }
  return checker
}

const DIALECTS = { oas2: "draft4", oas3_0: "draft4", oas3_1: "draft2020-12", oas3_2: "draft2020-12" } as const

/** Spectral's `oasExample` validation (`DocumentValidator.results`); closed objects validate a 2020-12 copy. */
export const nativeChecker = (
  root: unknown,
  version: SpecVersion,
  schemas: () => readonly ModelNode[],
  closed: boolean,
): Checker =>
  checkerFor(root, `native:${version}:${String(closed)}`, () => {
    const open = version === "async2" || version === "async3" ? "draft7" : DIALECTS[version]
    const draft4 = open === "draft4"
    const document = closed ? redoclyCopy(root, schemas(), { closed, draft4 }) : root
    const validator = new DocumentValidator(document, {
      dialect: closed ? "draft2020-12" : open,
      oas2: version === "oas2",
      nullableMessage: draft4,
    })
    return (item) => {
      const node = validator.nodeAt(item.schema)
      if (node === undefined) return []
      return validator
        .results(node, valueOf(root, item.value), item.path, { scope: item.scope, allErrors: item.allErrors })
        .map((result) => ({
          path: result.path,
          message: nativeExampleMessage(result.message, item.path, result.path),
          onKey: false,
        }))
    }
  })

const MESSAGE = "Example value must conform to the schema"

const placed = (item: ExampleItem, problem: ExampleProblem): Placed => ({
  path: [...item.path, ...problem.path],
  message: `${MESSAGE}: ${problem.message}.`,
  onKey: problem.onKey,
  ...(problem.suggest === undefined ? {} : { suggest: problem.suggest }),
})

/** A `$ref` example value is validated as its target (Spectral's resolved document). */
const valueOf = (root: unknown, value: unknown): unknown => (isRef(value) ? resolveRef(root, value).value : value)

/**
 * Redocly's validation: its Ajv fork played on a 2020-12 view of the bundle (`redoclyView`), with its options. The
 * `readOnly`/`writeOnly` walk reads the bundle itself: the view changes no member it reads.
 */
export const redoclyChecker = (
  root: unknown,
  version: SpecVersion,
  schemas: () => readonly ModelNode[],
  closed: boolean,
): Checker =>
  checkerFor(root, `redocly:${version}:${String(closed)}`, () => {
    const view = redoclyView(root, schemas(), { closed, draft4: version === "oas2" || version === "oas3_0" })
    // Redocly's Ajv options: cycles followed in one document, `discriminator: true`, `multipleOfPrecision: 6`
    const validator = new DocumentValidator(view.document, {
      overlay: view.overlay,
      dialect: "draft2020-12",
      metaValidation: false,
      cycles: "follow",
      discriminator: true,
      multipleOfPrecision: 6,
    })
    return (item) => {
      const node = validator.nodeAt(item.schema)
      if (node === undefined) return []
      const value = item.value
      const outcome = validator.check(node, value, { scope: item.scope, allErrors: true })
      if (outcome === "skip") return []
      // Redocly's `validateExample` drops this one compile error of its Ajv fork: the example is not validated
      if (outcome !== null && !Array.isArray(outcome))
        return outcome.message === NO_COMPOSITE ? [] : [errored(item, outcome.message)]
      const errors = (outcome ?? []).map(redoclyProblem)
      const context = contextProblems(root, valueAt(root, fromPointer(item.schema)), value, item.scope)
      return [...errors, ...context].map((problem) => placed(item, problem))
    }
  })

const NO_COMPOSITE = "discriminator: requires oneOf or anyOf composite keyword"

/** Redocly's report of a schema its Ajv cannot compile: at the schema. */
const errored = (item: ExampleItem, message: string): Placed => ({
  path: item.erroredAt ?? fromPointer(item.schema),
  message: `Example validation errored: ${message}.`,
  onKey: false,
})
