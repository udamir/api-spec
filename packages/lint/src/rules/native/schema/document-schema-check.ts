// `document-schema`'s type-tree check, shared by the v1 rule and its tree port: Redocly's walk of the document by its
// version's type tree with `struct`'s checks at every node, and the report of each problem (its place, key flag,
// suggestions and the `$ref` site it was reached through).

import { isPlainObject, type JsonPath } from "../../../core/index.ts"
import { NATIVE_MESSAGES, REDOCLY_MESSAGES } from "./document-schema-messages.ts"
import { resolveTreeRef } from "./document-schema-refs.ts"
import { checkNode, type StructContext, type StructProblem } from "./document-schema-struct.ts"
import { treeOf, type TreeVersion } from "./document-schema-trees.ts"
import { walkDocument, type Visit } from "./document-schema-walk.ts"

/** The settings of a request: Redocly's profile is `struct`; the native one follows the options. */
export interface Settings {
  readonly redocly: boolean
  readonly typeTree: boolean
  readonly patternSyntax: boolean
}

const isRef = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isPlainObject(value) && typeof value["$ref"] === "string"

const differs = (left: JsonPath, right: JsonPath): boolean =>
  left.length !== right.length || left.some((segment, i) => String(segment) !== String(right[i]))

/** A struct problem as a report below the document's root. */
export interface StructReportOf {
  readonly message: string
  readonly path: JsonPath
  readonly onKey?: true
  readonly suggest?: readonly string[]
  readonly from?: { readonly path: JsonPath }
}

/** A problem of the struct walk, with the visit it was found at (valid during the call only). */
export type StructReport = (visit: Visit, problem: StructProblem) => void

/** Walks the document by its version's type tree (Redocly's `struct`), reporting each problem with its visit. */
export const walkStruct = (root: unknown, version: TreeVersion, redocly: boolean, report: StructReport): void => {
  const types = treeOf(version, redocly)
  // one context for the whole walk: `report` reports on the node being visited (the walk sets it before each check)
  let current!: Visit
  const struct: StructContext = {
    resolve: (value) => (isRef(value) ? resolveTreeRef(root, value)?.node : value),
    booleanSchemas: version === "oas3_1" || version === "oas3_2",
    messages: redocly ? REDOCLY_MESSAGES : NATIVE_MESSAGES,
    report: (problem) => report(current, problem),
  }
  walkDocument(root, types.Root, (visit) => {
    current = visit
    checkNode(visit, struct)
  })
}

/** The report of a struct problem below the document: its place, key flag, suggestions and `$ref` site. */
export const structReport = (visit: Visit, problem: StructProblem): StructReportOf => {
  const path = visit.path
  const rawPath = visit.rawPath
  return {
    message: problem.message,
    path: [...path, ...problem.path],
    ...(problem.onKey ? { onKey: true } : {}),
    ...(problem.suggest === undefined || problem.suggest.length === 0 ? {} : { suggest: problem.suggest }),
    ...(differs(rawPath, path) ? { from: { path: rawPath } } : {}),
  }
}
