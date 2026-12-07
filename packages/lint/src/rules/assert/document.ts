// Assertions that need more than the value: `schema` and `format` (through `@api-spec/jv`, Spectral's `schema`
// messages), `ref` (the subject as written is a `$ref`), `references` (used, unused, resolvable within the bundle) and
// `unique` (a collector over the model crawl, per scope).

import { getProp, getString, isObjectLike, pathToPointer, type JsonPath, type ModelNode } from "../../core/index.ts"
import { SchemaValidator } from "@api-spec/jv"
import { patternRegExp } from "../spectral/core/pattern.ts"
import { printValue } from "../spectral/print.ts"
import { fail, PROPERTY, valueText } from "./messages.ts"
import type { Assertion, CheckEnv, RunState, Subject } from "./types.ts"

let validator: SchemaValidator | undefined

/**
 * Spectral's `schema` function on the subject (default dialect detection, first error only), called with the subject's
 * full path as Spectral's is (its messages name the last segment), the result paths made relative to the node again.
 */
export const schemaAssertion =
  (schema: object): Assertion =>
  (subject, env) => {
    validator ??= new SchemaValidator()
    const base = env.node.path.length
    return validator
      .results(subject.value, [...env.node.path, ...subject.path], { schema })
      .map((result) => fail(result.message, result.path.slice(base)))
  }

/** A string format as JSON Schema's `format` checks it (ajv-formats "full"); other values pass. */
export const formatAssertion = (format: string): Assertion => schemaAssertion({ format })

/**
 * The `$ref` of a subject as written: the engine's `writtenRef` when the subject is a node of the bundle (bundling
 * inlines references and rewrites external ones to bundle pointers), else the `$ref` member of the value.
 */
const writtenRefOf = (subject: Subject, env: CheckEnv): string | undefined =>
  (isObjectLike(subject.raw) ? env.writtenRef?.([...env.node.path, ...subject.path])?.ref : undefined) ??
  getString(subject.raw, "$ref")

/**
 * `ref: true` (a reference), `ref: false` (not one), `ref: "<pattern>"` (a reference whose `$ref`, as written,
 * matches).
 */
export const refAssertion =
  (condition: boolean | string): Assertion =>
  (subject, env) => {
    const ref = writtenRefOf(subject, env)
    if (condition === true) return ref === undefined ? [fail(`${PROPERTY}must be a reference`, subject.path)] : []
    if (condition === false) return ref === undefined ? [] : [fail(`${PROPERTY}must not be a reference`, subject.path)]
    if (ref !== undefined && patternRegExp(condition).test(ref)) return []
    return [fail(`${PROPERTY}must be a reference matching ${printValue(condition)}`, subject.path)]
  }

/** The data the model was built on: the root of the node's parent chain. */
const rootOf = (node: ModelNode): unknown => {
  let current = node
  for (let parent = current.parent(); parent !== undefined; parent = current.parent()) current = parent
  return current.value
}

const decodeLocal = (ref: string): string | undefined => {
  if (!ref.startsWith("#")) return undefined
  try {
    return decodeURIComponent(ref.slice(1))
  } catch {
    return undefined
  }
}

const addTarget = (pointers: Set<string>, pointer: string): void => {
  const tokens = pointer.split("/")
  for (let end = 1; end <= tokens.length; end++) pointers.add(tokens.slice(0, end).join("/"))
}

/** Every pointer a local `$ref` of `root` targets, with all its ancestors (a reference into a node uses it). */
const referencedPointers = (root: unknown): Set<string> => {
  const pointers = new Set<string>()
  const seen = new Set<object>()
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const value = stack.pop()
    if (!isObjectLike(value) || seen.has(value)) continue
    seen.add(value)
    const pointer = decodeLocal(getString(value, "$ref") ?? "")
    if (pointer !== undefined) addTarget(pointers, pointer)
    for (const child of Object.values(value) as unknown[]) stack.push(child)
  }
  return pointers
}

/** The model root of the run, found on first use. */
const rootFor = (env: CheckEnv): unknown => {
  env.state.root ??= rootOf(env.node)
  return env.state.root
}

/** The run's reference index, built on first use. */
const referenced = (env: CheckEnv): ReadonlySet<string> => {
  env.state.referenced ??= referencedPointers(rootFor(env))
  return env.state.referenced
}

const resolves = (root: unknown, pointer: string): boolean => {
  let current: unknown = root
  for (const token of pointer.split("/").slice(1))
    current = getProp(current, token.replaceAll("~1", "/").replaceAll("~0", "~"))
  return current !== undefined
}

/** A JSON pointer (`/a/b`, not URI-encoded) of a path. */
const plainPointer = (path: JsonPath): string =>
  path.map((segment) => `/${String(segment).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("")

/** `references: used | unused | resolvable`. */
export const referencesAssertion =
  (state: "used" | "unused" | "resolvable"): Assertion =>
  (subject, env) => {
    if (state === "resolvable") {
      const ref = getString(subject.raw, "$ref")
      if (ref === undefined) return []
      const pointer = decodeLocal(ref)
      if (pointer !== undefined && resolves(rootFor(env), pointer)) return []
      return [fail(`Reference ${JSON.stringify(ref)} cannot be resolved`, subject.path)]
    }
    const used = referenced(env).has(plainPointer([...env.node.path, ...subject.path]))
    if (used === (state === "used")) return []
    return [fail(used ? "{{path}} must not be referenced" : "{{path}} is not referenced", subject.path)]
  }

const SCOPE_WORDS: Readonly<Record<string, string>> = { Api: "API", Service: "service", Type: "type" }

/** The scope's identity (its pointer) for a node: the nearest ancestor of the scope's kind or label. */
const scopeOf = (node: ModelNode, scope: string): string | undefined =>
  scope === "Api" ? "" : node.parent(scope)?.pointer()

const seenValues = (state: RunState, id: number, scope: string): Map<string, JsonPath> => {
  let scopes = state.unique.get(id)
  if (scopes === undefined) {
    scopes = new Map<string, Map<string, JsonPath>>()
    state.unique.set(id, scopes)
  }
  let values = scopes.get(scope)
  if (values === undefined) {
    values = new Map<string, JsonPath>()
    scopes.set(scope, values)
  }
  return values
}

/**
 * `unique: <kind or label>`: a primitive value appears once in its scope (the node's nearest ancestor of that kind;
 * `Api`: the document); later occurrences are reported.
 */
export const uniqueAssertion =
  (scope: string, id: number): Assertion =>
  (subject, env) => {
    const value = subject.value
    const key = scopeOf(env.node, scope)
    if (key === undefined || value === null || isObjectLike(value)) return []
    const path = [...env.node.path, ...subject.path]
    const values = seenValues(env.state, id, key)
    const valueKey = JSON.stringify(value)
    const first = values.get(valueKey)
    if (first === undefined) values.set(valueKey, path)
    if (first === undefined || pathToPointer(first) === pathToPointer(path)) return []
    const item = { value, path: subject.path, atValue: subject.atValue }
    return [
      fail(
        `${valueText(item)} must be unique in the ${SCOPE_WORDS[scope] ?? scope} (also at ${pathToPointer(first)})`,
        subject.path,
      ),
    ]
  }
