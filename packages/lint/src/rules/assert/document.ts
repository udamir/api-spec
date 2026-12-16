// Assertions that read more than the subject's value: `schema` and `format` (JSON Schema validation by
// `@api-spec/jv`), `ref` (the subject as written is a reference), `references` (the local references of the document
// that target the subject) and `unique` (values seen across the nodes of a scope, kept in the rule's run state).

import { describeErrors, SchemaValidator, type ValidationError } from "@api-spec/jv"
import { syncCrawl } from "json-crawl"
import { fromPointer, getPath, isPlainObject, toPointer, type JsonPath, type ModelNode } from "../../core/index.ts"
import { quote, unresolved } from "../../native/catalog/messages.ts"
import { fail, itemsOf, subjectItem, subjectName } from "./messages.ts"
import { patternRegExp } from "./values.ts"
import type { Assertion, CheckEnv, RunState, Subject } from "./types.ts"

/** One validator for every check: it holds the prepared schemas of the configuration's checks. */
const validator = new SchemaValidator({ unicodeRegExp: true })

/** Why a schema cannot be used (it does not compile), or undefined. */
export const schemaIssue = (schema: object): string | undefined => {
  const outcome = validator.check(schema, null, { allErrors: true })
  if (outcome === null || Array.isArray(outcome)) return undefined
  /* v8 ignore next -- standalone schemas never skip: a missing reference is a compile issue */
  return typeof outcome === "string" ? "it refers to a schema that is not available" : outcome.message
}

const errorsOf = (schema: object, value: unknown): readonly ValidationError[] => {
  const outcome = validator.check(schema, value, { allErrors: true })
  return Array.isArray(outcome) ? outcome : []
}

/**
 * `schema`: the subject is valid against the JSON Schema (its `$schema` names the dialect, draft 7 by default). One
 * failure per invalid place of the value, at that place, with the validator's description of the errors there:
 * `"x" does not match the schema: Object must have required property "a"`.
 */
export const schemaAssertion =
  (schema: object): Assertion =>
  (subject, env) => {
    const errors = errorsOf(schema, subject.value)
    if (errors.length === 0) return []
    const name = subjectName(subject, env)
    return describeErrors(errors, [], subject.value).map((description) =>
      fail(`${name} does not match the schema: ${description.error}`, [
        ...subject.path,
        ...fromPointer(description.path),
      ]),
    )
  }

/**
 * `format`: the subject is valid for the format as JSON Schema's `format` keyword checks it: the number formats
 * (`int32`, `int64`, `float`, `double`) check numbers, the others strings; a value of another type passes.
 */
export const formatAssertion = (format: string): Assertion => {
  const schema = { format }
  return (subject, env) =>
    errorsOf(schema, subject.value).length === 0
      ? []
      : [fail(`${subjectItem(subject, env).label} is not a valid ${quote(format)}`, subject.path)]
}

/** The `$ref` of the subject as written (where the engine knows it), else the `$ref` member of its value. */
const writtenRefOf = (subject: Subject, env: CheckEnv): string | undefined => {
  if (!isPlainObject(subject.raw)) return undefined
  const written = env.writtenRef?.([...env.node.path, ...subject.path])?.ref
  if (written !== undefined) return written
  const ref = subject.raw["$ref"]
  return typeof ref === "string" ? ref : undefined
}

/**
 * `ref: true`: the subject as written is a reference object (also one the bundle inlined); `false`: it is not; a
 * regular expression: it is one whose `$ref` as written in its file matches the expression.
 */
export const refAssertion = (condition: boolean | string): Assertion => {
  const expression = typeof condition === "string" ? patternRegExp(condition) : undefined
  return (subject, env) => {
    const ref = writtenRefOf(subject, env)
    const name = subjectName(subject, env)
    if (condition === false)
      return ref === undefined ? [] : [fail(`${name} is a reference to ${quote(ref)}`, subject.path)]
    if (expression === undefined) return ref === undefined ? [fail(`${name} is not a reference`, subject.path)] : []
    if (ref === undefined) return [fail(`${name} is not a reference matching ${quote(condition)}`, subject.path)]
    expression.lastIndex = 0
    return expression.test(ref)
      ? []
      : [fail(`Reference ${quote(ref)} does not match ${quote(condition)}`, subject.path)]
  }
}

/** Every pointer a local `$ref` of the document targets, with each of its ancestors (a reference into a node uses it). */
const referencedPointers = (root: unknown): ReadonlySet<string> => {
  const pointers = new Set<string>()
  const seen = new Set<object>()
  syncCrawl(root, ({ value }) => {
    if (!isPlainObject(value) && !Array.isArray(value)) return undefined
    if (seen.has(value)) return { done: true }
    seen.add(value)
    const ref = isPlainObject(value) ? value["$ref"] : undefined
    if (typeof ref !== "string" || !ref.startsWith("#")) return undefined
    const target = fromPointer(ref)
    for (let length = 0; length <= target.length; length++) pointers.add(toPointer(target.slice(0, length)))
    return undefined
  })
  return pointers
}

const referenced = (state: RunState): ReadonlySet<string> => (state.referenced ??= referencedPointers(state.root))

/** True when a local `$ref` names a place the document has. */
const resolves = (ref: string, root: unknown): boolean =>
  ref.startsWith("#") && getPath(root, fromPointer(ref)) !== undefined

/**
 * `references: used`: a local `$ref` of the document targets the subject or a place inside it; `unused`: none does;
 * `resolvable`: the subject's own `$ref` names a place of the document.
 */
export const referencesAssertion =
  (state: "used" | "unused" | "resolvable"): Assertion =>
  (subject, env) => {
    const name = subjectName(subject, env)
    if (state === "resolvable") {
      const ref = isPlainObject(subject.raw) ? subject.raw["$ref"] : undefined
      if (typeof ref !== "string" || resolves(ref, env.state.root)) return []
      return [fail(unresolved(ref), subject.path)]
    }
    const used = referenced(env.state).has(toPointer([...env.node.path, ...subject.path]))
    if (state === "used") return used ? [] : [fail(`${name} is not referenced`, subject.path)]
    return used ? [fail(`${name} is referenced`, subject.path)] : []
  }

/** How a message names the scope of `unique`. */
const SCOPE_WORDS: Readonly<Record<string, string>> = { Api: "the API", Service: "the service", Type: "the type" }

/** The node that bounds a scope: the nearest ancestor of the kind (`Api`: the document); undefined without one. */
const scopeOf = (node: ModelNode, scope: string): string | undefined => {
  if (scope === "Api") return ""
  const parent = node.parent(scope)
  return parent === undefined ? undefined : toPointer(parent.path)
}

const isPrimitive = (value: unknown): boolean => value === null || typeof value !== "object"

/**
 * `unique: <kind>`: each primitive value of the subject (or of its items) appears once among the nodes of the scope
 * (the nearest ancestor of that kind or label; `Api`: the document). Every later occurrence is reported; a node
 * without an ancestor of that kind passes. A node reached more than once (through references) counts once.
 */
export const uniqueAssertion = (scope: string, id: number): Assertion => {
  const where = SCOPE_WORDS[scope] ?? `the enclosing ${quote(scope)}`
  return (subject, env) => {
    let scopes = env.state.unique.get(id)
    if (scopes === undefined) env.state.unique.set(id, (scopes = new Map<string, Map<string, JsonPath>>()))
    const bound = scopeOf(env.node, scope)
    if (bound === undefined) return []
    let seen = scopes.get(bound)
    if (seen === undefined) scopes.set(bound, (seen = new Map<string, JsonPath>()))
    const failures = []
    for (const item of itemsOf(subject, env)) {
      if (!isPrimitive(item.value)) continue
      const key = JSON.stringify(item.value)
      const path: JsonPath = [...env.node.path, ...item.path]
      const first = seen.get(key)
      if (first === undefined) seen.set(key, path)
      else if (toPointer(first) !== toPointer(path))
        failures.push(fail(`${item.label} is not unique in ${where}`, item.path))
    }
    return failures
  }
}
