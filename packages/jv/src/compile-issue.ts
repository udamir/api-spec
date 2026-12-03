// What Ajv throws while compiling a schema, found by walking the node graph in Ajv's compile order: the type
// (`getSchemaTypes`), then every keyword in rule order with its usage checks (dependencies, value type) and its own
// errors (invalid regular expressions, an empty enum, `id`, draft-4 exclusive limits, unresolvable references),
// descending into subschemas where Ajv compiles them. Memoized per node; a reference cycle sees `null` (compiled).

import { isObject, itemAt } from "@fast-lint/core"
import { K_FALSE, K_MISSING, K_NORMAL, K_REF, K_TRUE, VOCAB_2019, VOCAB_2020, type Vocab } from "./constants.ts"
import { containsEvaluates, containsRuns, evaluatesAll } from "./evaluated.ts"
import { keywordOrder, schemaTypes, validSchemaType } from "./keywords.ts"
import type { PropsProgram } from "./eval-props.ts"
import type { ArrKw, NodeSource, SNode } from "./node.ts"
import type { CompileIssue } from "./types.ts"

export interface IssueSource extends NodeSource {
  readonly vocab: Vocab
  /** Replayed evaluated properties (eval-props.ts): the state `unevaluatedProperties` compiles with. */
  readonly programs: ReadonlyMap<SNode, PropsProgram> | null
  /** OpenAPI 2.0: oasExample drops a boolean `required` (a parameter's) before Ajv sees the schema. */
  readonly oas2: boolean
}

type Handler = (c: IssueSource, node: SNode) => CompileIssue | null

const issueOf = (node: SNode, keyword: string): CompileIssue | null => node.issues?.get(keyword) ?? null

const child = (c: IssueSource, node: SNode | null): CompileIssue | null =>
  node === null || node.kind === K_TRUE ? null : compileIssue(c, node)

const children = (c: IssueSource, nodes: readonly SNode[]): CompileIssue | null => {
  for (const node of nodes) {
    const issue = child(c, node)
    if (issue !== null) return issue
  }
  return null
}

const usageIssue = (c: IssueSource, raw: Readonly<Record<string, unknown>>, keyword: string): CompileIssue | null => {
  if (keyword.startsWith("format") && keyword !== "format" && raw["format"] === undefined)
    return { missing: false, message: `parent schema must have dependencies of ${keyword}: format` }
  const types = schemaTypes(c.vocab, keyword)
  const value = raw[keyword]
  if (keyword === "required" && c.oas2 && typeof value === "boolean") return null
  if (keyword === "additionalProperties" || validSchemaType(value, types)) return null
  return { missing: false, message: `${keyword} value must be ${JSON.stringify(types)}` }
}

/** The keyword group of a present keyword (Ajv compiles a keyword only when its group exists). */
const present = <T>(group: T | null): T => {
  /* v8 ignore next -- a keyword of a group is present only when the group was prepared */
  if (group === null) throw new RangeError("keyword group missing")
  return group
}

const clause = (node: SNode | null): SNode | null => (node === null || node.kind === K_TRUE ? null : node)

const anyIssue: Handler = (c, node) => {
  const a = present(node.any)
  return a.anyOfSkip ? null : children(c, present(a.anyOf))
}

const ifIssue: Handler = (c, node) => {
  const a = present(node.any)
  const thenS = clause(a.thenS)
  const elseS = clause(a.elseS)
  if (thenS === null && elseS === null) return null
  return child(c, a.ifS) ?? child(c, thenS) ?? child(c, elseS)
}

const refIssue: Handler = (c, node) => issueOf(node, "$ref") ?? child(c, present(node.any).ref)

const additionalItemsIssue: Handler = (c, node) => {
  const k = present(node.arr)
  return k.tuple === null || k.addItems?.kind === K_FALSE ? null : child(c, k.addItems)
}

const itemsIssue: Handler = (c, node) => {
  const k = present(node.arr)
  if (k.tuple === null) return child(c, k.items)
  if (c.vocab !== VOCAB_2020) return children(c, present(k.tuple))
  return k.addItems?.kind === K_FALSE ? null : child(c, k.addItems)
}

const containsIssue: Handler = (c, node) => {
  const k = present(node.arr)
  return containsRuns(k) ? child(c, k.contains) : null
}

const patternIssues = (c: IssueSource, node: SNode, withSchemas: boolean): CompileIssue | null => {
  const k = present(node.obj)
  for (let i = 0; i < k.patternSrcs.length; i++) {
    const own = issueOf(node, `patternProperties:${itemAt(k.patternSrcs, i)}`)
    const issue = own ?? (withSchemas ? child(c, itemAt(k.patternNodes, i)) : null)
    if (issue !== null) return issue
  }
  return null
}

const additionalPropertiesIssue: Handler = (c, node) => {
  const schema = present(node.obj).addProps
  if (schema === null || schema.kind === K_TRUE) return null
  return patternIssues(c, node, false) ?? (schema.kind === K_FALSE ? null : child(c, schema))
}

const patternPropertiesIssue: Handler = (c, node) => {
  const k = present(node.obj)
  const compiles = c.vocab >= VOCAB_2019 || k.patternNodes.some((n) => n.kind !== K_TRUE)
  return compiles ? patternIssues(c, node, true) : null
}

const dependentIssue = (c: IssueSource, deps: readonly { readonly node: SNode }[] | null): CompileIssue | null =>
  children(
    c,
    present(deps).map((d) => d.node),
  )

/** `items`, `additionalItems` with a tuple or a running `contains` already evaluate every item. */
const ownAllItems = (k: ArrKw): boolean => k.items !== null || k.addItems !== null || containsEvaluates(k)

const unevaluatedItemsIssue: Handler = (c, node) => {
  const k = present(node.arr)
  return evaluatesAll(c, node, false) || ownAllItems(k) ? null : child(c, k.unevaluated)
}

const unevaluatedPropertiesIssue: Handler = (c, node) => {
  const k = present(node.obj)
  const replayed = c.programs?.get(node)
  const all = replayed === undefined ? evaluatesAll(c, node, true) || k.addProps !== null : replayed.uneval === true
  return all ? null : child(c, k.unevaluated)
}

const ID_ISSUE: CompileIssue = { missing: false, message: 'NOT SUPPORTED: keyword "id", use "$id" for schema ID' }
const EMPTY_ENUM: CompileIssue = { missing: false, message: "enum must have non-empty array" }

const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ["$dynamicRef", (_, node) => issueOf(node, "$dynamicRef")],
  ["$recursiveRef", (_, node) => issueOf(node, "$recursiveRef")],
  ["id", () => ID_ISSUE],
  ["$ref", refIssue],
  ["enum", (_, node) => (present(node.any).enumVals?.length === 0 ? EMPTY_ENUM : null)],
  ["not", (c, node) => child(c, present(node.any).not)],
  ["anyOf", anyIssue],
  ["oneOf", (c, node) => children(c, present(present(node.any).oneOf))],
  ["allOf", (c, node) => children(c, present(present(node.any).allOf))],
  ["if", ifIssue],
  ["exclusiveMaximum", (_, node) => issueOf(node, "exclusiveMaximum")],
  ["exclusiveMinimum", (_, node) => issueOf(node, "exclusiveMinimum")],
  ["pattern", (_, node) => issueOf(node, "pattern")],
  ["formatMaximum", (_, node) => issueOf(node, "formatMaximum")],
  ["formatMinimum", (_, node) => issueOf(node, "formatMinimum")],
  ["formatExclusiveMaximum", (_, node) => issueOf(node, "formatExclusiveMaximum")],
  ["formatExclusiveMinimum", (_, node) => issueOf(node, "formatExclusiveMinimum")],
  ["additionalItems", additionalItemsIssue],
  ["items", itemsIssue],
  ["prefixItems", (c, node) => children(c, present(present(node.arr).tuple))],
  ["contains", containsIssue],
  ["unevaluatedItems", unevaluatedItemsIssue],
  ["propertyNames", (c, node) => child(c, present(node.obj).propertyNames)],
  ["additionalProperties", additionalPropertiesIssue],
  ["dependencies", (c, node) => dependentIssue(c, present(node.obj).depsSchema)],
  ["properties", (c, node) => children(c, present(node.obj).propNodes)],
  ["patternProperties", patternPropertiesIssue],
  ["dependentSchemas", (c, node) => dependentIssue(c, present(node.obj).depSchemas)],
  ["unevaluatedProperties", unevaluatedPropertiesIssue],
])

const keywordsIssue = (c: IssueSource, node: SNode): CompileIssue | null => {
  const raw = node.raw
  /* v8 ignore next -- a normal node is prepared from an object */
  if (!isObject(raw)) return null
  for (const keyword of keywordOrder(c.vocab)) {
    if (raw[keyword] === undefined) continue
    const issue = usageIssue(c, raw, keyword) ?? HANDLERS.get(keyword)?.(c, node) ?? null
    if (issue !== null) return issue
  }
  return null
}

const computeIssue = (c: IssueSource, node: SNode): CompileIssue | null => {
  if (node.kind === K_MISSING) return issueOf(node, "$ref")
  if (node.kind === K_REF) {
    const target = c.target(node)
    return issueOf(node, "$ref") ?? compileIssue(c, target)
  }
  if (node.kind !== K_NORMAL) return null
  return issueOf(node, "") ?? keywordsIssue(c, node)
}

/** What Ajv throws when it compiles `node` (with everything it reaches), or `null`. */
export const compileIssue = (c: IssueSource, node: SNode): CompileIssue | null => {
  if (node.issue !== undefined) return node.issue
  node.issue = null
  const issue = computeIssue(c, node)
  node.issue = issue
  return issue
}
