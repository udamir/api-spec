// What Ajv throws while compiling a schema, found by walking the node graph in Ajv's compile order: the type
// (`getSchemaTypes`), then every keyword in rule order with its usage checks (dependencies, value type) and its own
// errors (invalid regular expressions, an empty enum, `id`, draft-4 exclusive limits, unresolvable references),
// descending into subschemas where Ajv compiles them, then ajv-errors' `errorMessage` (a post keyword: a value its
// meta-schema rejects, a template pointer `getData` cannot compile). Memoized per node; a reference cycle sees
// `null` (compiled). The `errorMessage` issues depend on where Ajv compiles the schema (its error schema path, data
// level, whether errors are created), so a schema with such a value is walked with places instead of the memo.

import { isObject, itemAt } from "./base.ts"
import { K_FALSE, K_MISSING, K_NORMAL, K_REF, K_TRUE, VOCAB_2019, VOCAB_2020, type Vocab } from "./constants.ts"
import { NULL_SCHEMA } from "./compiler.ts"
import { errorMessageValueIssue, pointerIssue, Pointer } from "./error-message.ts"
import { containsEvaluates, containsRuns, evaluatesAll } from "./evaluated.ts"
import { keywordOrder, schemaTypes, validSchemaType } from "./keywords.ts"
import type { Programs } from "./eval-ops.ts"
import type { ArrKw, NodeSource, SNode, Step } from "./node.ts"
import { someNode } from "./replay.ts"
import type { CompileIssue } from "./types.ts"

export interface IssueSource extends NodeSource {
  readonly vocab: Vocab
  /** Replayed evaluated properties and items (eval-props.ts): the states `unevaluated*` compile with. */
  readonly programs: Programs | null
  /** OpenAPI 2.0: oasExample drops a boolean `required` (a parameter's) before Ajv sees the schema. */
  readonly oas2: boolean
  /** ajv-errors' `errorMessage` is a keyword (Spectral's allErrors instance). */
  readonly errorMessages: boolean
  /** Standalone schemas: Ajv inlines or calls reference targets; otherwise Spectral's resolved tree. */
  readonly applyRefSiblings: boolean
}

/** Where Ajv compiles a schema: its error schema path, its data level in the function, whether it creates errors. */
interface Place {
  readonly path: string
  readonly level: number
  readonly errors: boolean
}

const FUNCTION_ROOT: Place = { path: "#", level: 0, errors: true }

/** One walk: the compiler, and the place of the schema being compiled (`null`: the memoized walk without places). */
interface Walk {
  readonly c: IssueSource
  readonly place: Place | null
  /** Issues per node and place (unused without places). */
  readonly memo: Map<SNode, Map<string, CompileIssue | null>>
}

const NO_MEMO = new Map<SNode, Map<string, CompileIssue | null>>()

/** How a keyword reaches a subschema: its schema path segment, whether the data moves down, `quiet`: no errors. */
const at = (seg: string, data: boolean, quiet = false): Reach => ({ seg, data, quiet })

interface Reach {
  readonly seg: string
  readonly data: boolean
  readonly quiet: boolean
}

const reachStep = (step: Step, data = true): Reach => at(step.seg, data)

type Handler = (w: Walk, node: SNode) => CompileIssue | null

const issueOf = (node: SNode, keyword: string): CompileIssue | null => node.issues?.get(keyword) ?? null

const placeBelow = (place: Place, reach: Reach): Place => ({
  path: `${place.path}/${reach.seg}`,
  level: place.level + (reach.data ? 1 : 0),
  errors: place.errors && !reach.quiet,
})

const child = (w: Walk, node: SNode | null, reach: Reach): CompileIssue | null => {
  if (node === null || node.kind === K_TRUE) return null
  return w.place === null ? compileIssue(w.c, node) : placedIssue(w, node, placeBelow(w.place, reach))
}

const children = (
  w: Walk,
  nodes: readonly SNode[],
  reach: (i: number) => Reach,
  nullIssue: CompileIssue | null = null,
): CompileIssue | null => {
  for (let i = 0; i < nodes.length; i++) {
    const node = itemAt(nodes, i)
    const issue =
      nullIssue !== null && node.raw === null && node.kind === K_MISSING ? nullIssue : child(w, node, reach(i))
    if (issue !== null) return issue
  }
  return null
}

const stepsOf = (steps: readonly Step[], data: boolean) => (i: number) => reachStep(itemAt(steps, i), data)

const usageIssue = (c: IssueSource, raw: Readonly<Record<string, unknown>>, keyword: string): CompileIssue | null => {
  if (keyword.startsWith("format") && keyword !== "format" && raw["format"] === undefined)
    return { missing: false, message: `parent schema must have dependencies of ${keyword}: format` }
  const types = schemaTypes(c.vocab, keyword)
  const value = raw[keyword]
  if (keyword === "required" && c.oas2 && typeof value === "boolean") return null
  if (validSchemaType(value, types)) return null
  return { missing: false, message: `${keyword} value must be ${JSON.stringify(types)}` }
}

/** The keyword group of a present keyword (Ajv compiles a keyword only when its group exists). */
const present = <T>(group: T | null): T => {
  /* v8 ignore next -- a keyword of a group is present only when the group was prepared */
  if (group === null) throw new RangeError("keyword group missing")
  return group
}

const clause = (node: SNode | null): SNode | null => (node === null || node.kind === K_TRUE ? null : node)

/** Ajv reads the id of a `null` branch it compiles (2019-09+, after `alwaysValidSchema` passed an earlier branch). */
const NULL_BRANCH: CompileIssue = { missing: false, message: "Cannot read properties of null (reading '$ref')" }

/**
 * `anyOf`: Ajv first looks for an always valid branch (`some`), which throws at a `null` branch before one; up to
 * draft 7 an always valid branch skips the keyword, from 2019-09 every branch is compiled.
 */
const anyIssue: Handler = (w, node) => {
  const a = present(node.any)
  if (a.discriminated) return null
  const branches = present(a.anyOf)
  const firstNull = branches.findIndex((n) => n.raw === null && n.kind === K_MISSING)
  const firstValid = branches.findIndex((n) => n.kind === K_TRUE)
  if (firstNull >= 0 && (firstValid < 0 || firstNull < firstValid)) return NULL_SCHEMA
  if (a.anyOfSkip) return null
  return children(w, branches, stepsOf(a.anyOfSteps, false), NULL_BRANCH)
}

/** `properties` and `patternProperties` filter out always valid members before compiling any of them. */
const nullMemberIssue = (nodes: readonly SNode[]): CompileIssue | null =>
  nodes.some((n) => n.raw === null && n.kind === K_MISSING) ? NULL_SCHEMA : null

const ifIssue: Handler = (w, node) => {
  const a = present(node.any)
  const thenS = clause(a.thenS)
  const elseS = clause(a.elseS)
  if (thenS === null && elseS === null) return null
  return (
    child(w, a.ifS, at("if", false, true)) ?? child(w, thenS, at("then", false)) ?? child(w, elseS, at("else", false))
  )
}

const refIssue: Handler = (w, node) => issueOf(node, "$ref") ?? child(w, present(node.any).ref, at("$ref", false))

const additionalItemsIssue: Handler = (w, node) => {
  const k = present(node.arr)
  return k.tuple === null || k.addItems?.kind === K_FALSE ? null : child(w, k.addItems, reachStep(k.addItemsStep))
}

const itemsIssue: Handler = (w, node) => {
  const k = present(node.arr)
  if (k.tuple === null) return child(w, k.items, at("items", true))
  if (w.c.vocab !== VOCAB_2020) return children(w, present(k.tuple), stepsOf(k.tupleSteps, true))
  return k.addItems?.kind === K_FALSE ? null : child(w, k.addItems, reachStep(k.addItemsStep))
}

const containsIssue: Handler = (w, node) => {
  const k = present(node.arr)
  return containsRuns(k) ? child(w, k.contains, at("contains", true)) : null
}

const patternIssues = (w: Walk, node: SNode, withSchemas: boolean): CompileIssue | null => {
  const k = present(node.obj)
  for (let i = 0; i < k.patternSrcs.length; i++) {
    const own = issueOf(node, `patternProperties:${itemAt(k.patternSrcs, i)}`)
    const issue =
      own ?? (withSchemas ? child(w, itemAt(k.patternNodes, i), reachStep(itemAt(k.patternSteps, i))) : null)
    if (issue !== null) return issue
  }
  return null
}

const additionalPropertiesIssue: Handler = (w, node) => {
  const schema = present(node.obj).addProps
  if (schema === null || schema.kind === K_TRUE) return null
  return (
    patternIssues(w, node, false) ??
    (schema.kind === K_FALSE ? null : child(w, schema, at("additionalProperties", true)))
  )
}

const patternPropertiesIssue: Handler = (w, node) => {
  const k = present(node.obj)
  const nullMember = nullMemberIssue(k.patternNodes)
  if (nullMember !== null) return nullMember
  const compiles = w.c.vocab >= VOCAB_2019 || k.patternNodes.some((n) => n.kind !== K_TRUE)
  return compiles ? patternIssues(w, node, true) : null
}

const dependentIssue = (
  w: Walk,
  deps: readonly { readonly node: SNode; readonly step: Step }[] | null,
): CompileIssue | null => {
  const list = present(deps)
  return children(
    w,
    list.map((d) => d.node),
    (i) => reachStep(itemAt(list, i).step, false),
  )
}

/** `items`, `additionalItems` with a tuple or a running `contains` already evaluate every item. */
const ownAllItems = (k: ArrKw): boolean => k.items !== null || k.addItems !== null || containsEvaluates(k)

const unevaluatedItemsIssue: Handler = (w, node) => {
  const k = present(node.arr)
  const replayed = w.c.programs?.first(node)
  const all = replayed === undefined ? evaluatesAll(w.c, node, false) || ownAllItems(k) : replayed.unevalItems === true
  return all ? null : child(w, k.unevaluated, at("unevaluatedItems", true))
}

const unevaluatedPropertiesIssue: Handler = (w, node) => {
  const k = present(node.obj)
  const replayed = w.c.programs?.first(node)
  const all = replayed === undefined ? evaluatesAll(w.c, node, true) || k.addProps !== null : replayed.uneval === true
  return all ? null : child(w, k.unevaluated, at("unevaluatedProperties", true))
}

const ID_ISSUE: CompileIssue = { missing: false, message: 'NOT SUPPORTED: keyword "id", use "$id" for schema ID' }
const EMPTY_ENUM: CompileIssue = { missing: false, message: "enum must have non-empty array" }

const HANDLERS: ReadonlyMap<string, Handler> = new Map<string, Handler>([
  ["$dynamicRef", (_, node) => issueOf(node, "$dynamicRef")],
  ["$recursiveRef", (_, node) => issueOf(node, "$recursiveRef")],
  ["id", () => ID_ISSUE],
  ["$ref", refIssue],
  ["enum", (_, node) => (present(node.any).enumVals?.length === 0 ? EMPTY_ENUM : null)],
  ["not", (w, node) => child(w, present(node.any).not, at("not", false, true))],
  ["anyOf", anyIssue],
  ["oneOf", (w, node) => (present(node.any).discriminated ? null : oneOfIssue(w, node))],
  ["allOf", (w, node) => children(w, present(present(node.any).allOf), stepsOf(present(node.any).allOfSteps, false))],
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
  [
    "prefixItems",
    (w, node) => children(w, present(present(node.arr).tuple), stepsOf(present(node.arr).tupleSteps, true)),
  ],
  ["contains", containsIssue],
  ["unevaluatedItems", unevaluatedItemsIssue],
  ["propertyNames", (w, node) => child(w, present(node.obj).propertyNames, at("propertyNames", true))],
  ["additionalProperties", additionalPropertiesIssue],
  ["dependencies", (w, node) => dependentIssue(w, present(node.obj).depsSchema)],
  [
    "properties",
    (w, node) => {
      const k = present(node.obj)
      return nullMemberIssue(k.propNodes) ?? children(w, k.propNodes, stepsOf(k.propSteps, true))
    },
  ],
  ["patternProperties", patternPropertiesIssue],
  ["dependentSchemas", (w, node) => dependentIssue(w, present(node.obj).depSchemas)],
  ["unevaluatedProperties", unevaluatedPropertiesIssue],
])

const oneOfIssue: Handler = (w, node) =>
  children(w, present(present(node.any).oneOf), stepsOf(present(node.any).oneOfSteps, false))

/** `discriminator`, the last keyword under Ajv's option: its own errors, then the branches it compiles. */
const discriminatorIssue: Handler = (w, node) => {
  const discriminator = node.obj?.discr ?? null
  if (discriminator === null) return issueOf(node, "discriminator")
  return children(w, discriminator.branches, stepsOf(discriminator.steps, false))
}

const keywordsIssue = (w: Walk, node: SNode): CompileIssue | null => {
  const raw = node.raw
  /* v8 ignore next -- a normal node is prepared from an object */
  if (!isObject(raw)) return null
  for (const keyword of keywordOrder(w.c.vocab)) {
    if (raw[keyword] === undefined) continue
    const issue = usageIssue(w.c, raw, keyword) ?? HANDLERS.get(keyword)?.(w, node) ?? null
    if (issue !== null) return issue
  }
  return lastIssue(w, node, raw)
}

/** The keywords Ajv compiles last: `discriminator` (added after the vocabularies), then ajv-errors' `errorMessage`. */
const lastIssue = (w: Walk, node: SNode, raw: Readonly<Record<string, unknown>>): CompileIssue | null => {
  const discriminator = raw["discriminator"] === undefined ? null : discriminatorIssue(w, node)
  if (discriminator !== null) return discriminator
  return w.place === null || !node.errorMessage ? null : errorMessageIssue(node, raw["errorMessage"], w.place)
}

/**
 * ajv-errors' `errorMessage` where Ajv compiles it: the meta-schema check of its value, then (unless errors are not
 * created there, inside `not` and an `if` condition) each template pointer in its compile order.
 */
const errorMessageIssue = (node: SNode, value: unknown, place: Place): CompileIssue | null => {
  const invalid = errorMessageValueIssue(value, place.path)
  if (invalid !== null) return { missing: false, message: invalid }
  if (!place.errors || node.em === null) return null
  for (const template of node.em.templates)
    for (const part of template.parts) {
      const message = part instanceof Pointer ? pointerIssue(part, place.level) : null
      if (message !== null) return { missing: false, message }
    }
  return null
}

const computeIssue = (w: Walk, node: SNode): CompileIssue | null => {
  if (node.kind === K_MISSING) return issueOf(node, "$ref")
  if (node.kind === K_REF) return issueOf(node, "$ref") ?? targetIssue(w, node)
  if (node.kind !== K_NORMAL) return null
  return issueOf(node, "") ?? keywordsIssue(w, node)
}

/** A reference target: in Spectral's resolved tree in place, inlined at the `$ref` string, or a called function. */
const targetIssue = (w: Walk, node: SNode): CompileIssue | null => {
  const target = w.c.target(node)
  const place = w.place
  if (place === null) return compileIssue(w.c, target)
  if (!w.c.applyRefSiblings) return placedIssue(w, target, place)
  return placedIssue(w, target, node.inline ? { ...place, path: node.ref } : FUNCTION_ROOT)
}

/** The walk with places, memoized per node and place. */
const placedIssue = (w: Walk, node: SNode, place: Place): CompileIssue | null => {
  const memo = w.memo
  const key = `${place.path}|${place.level}|${place.errors}`
  const byPlace = memo.get(node) ?? new Map<string, CompileIssue | null>()
  memo.set(node, byPlace)
  if (byPlace.has(key)) return byPlace.get(key) ?? null
  byPlace.set(key, null)
  const issue = computeIssue({ c: w.c, place, memo }, node)
  byPlace.set(key, issue)
  return issue
}

/** An `errorMessage` whose compile can fail: a value ajv-errors' meta-schema rejects, or a template. */
const placeSensitive = (node: SNode): boolean => node.errorMessage && (node.em === null || node.em.templates.length > 0)

/** What Ajv throws when it compiles `node` (with everything it reaches), or `null`. */
export const compileIssue = (c: IssueSource, node: SNode): CompileIssue | null => {
  if (node.issue !== undefined) return node.issue
  node.issue = null
  const issue = computeIssue({ c, place: null, memo: NO_MEMO }, node)
  node.issue = issue
  return issue
}

/**
 * What Ajv throws when it compiles `root` as the schema of a call (its function root), with the `errorMessage`
 * issues that depend on where a schema is compiled.
 */
export const rootIssue = (c: IssueSource, root: SNode): CompileIssue | null => {
  if (!c.errorMessages || !someNode(c, root, placeSensitive)) return compileIssue(c, root)
  return placedIssue({ c, place: FUNCTION_ROOT, memo: new Map() }, root, FUNCTION_ROOT)
}
