// The check compiler: a check object of a declarative rule (`when` or `then` item) → a native check of a model node.
//
// A check selects its subject (`property`, `field`, the node itself; `keys: true` for the list of an object's keys),
// applies its assertions in vocabulary order, and may hold `not` (a nested check that must fail) and canonical property
// shorthands (`deprecated: true`, `name: { pattern: … }`), each a nested check on the same node. `formats` limits a
// check to families or formats; `message` replaces the messages of the check's failures. On an absent subject only the
// presence assertions run: value and member assertions are skipped, as Spectral and Redocly skip absent values (D-69).

import { isPlainObject, type Format, type FormatFamily } from "../../core/index.ts"
import { selectField } from "../../query/index.ts"
import { fieldPath, fieldSubject, nodeSubject, propertySubject } from "./subject.ts"
import { KEYWORDS } from "./keywords.ts"
import { fail, PROPERTY } from "./messages.ts"
import {
  AssertionDefinitionError,
  type Assertion,
  type Check,
  type CheckEnv,
  type Failure,
  type Subject,
} from "./types.ts"
import {
  ASSERTIONS,
  CANONICAL_PROPERTIES,
  FAMILIES,
  FORMATS,
  PLACE_ASSERTIONS,
  PRESENCE_ASSERTIONS,
  SUBJECT_KEYS,
  type AssertionKeyword,
} from "./vocabulary.ts"

export interface CheckOptions {
  /** `unique` is allowed (top-level `then` items only: it keeps state across nodes). */
  readonly unique?: boolean
  /**
   * Spectral's dialect (`dialect: spectral` rules, what `aspec lint convert` writes): `field` selects Spectral's lint
   * targets (`@key`: each key, `$…`: a JSONPath, else a lodash path; on a value that is not an object, the value itself)
   * and `schema` reports an absent subject (`must exist`), as Spectral's core functions do.
   */
  readonly spectral?: boolean
  /** Path of the check in its definition, for errors. */
  readonly path?: readonly (string | number)[]
  /** Ids for stateful assertions; one counter per rule. */
  readonly nextId?: () => number
}

interface Context {
  readonly unique: boolean
  readonly path: readonly (string | number)[]
  readonly nextId: () => number
  readonly spectral: boolean
}

type Definition = Readonly<Record<string, unknown>>
type SelectSubject = (env: CheckEnv) => Subject | null

/** Assertions that run on an absent subject too. */
const PRESENCE: ReadonlySet<string> = new Set([...PRESENCE_ASSERTIONS, ...PLACE_ASSERTIONS])
/** Assertions that keep state across nodes: top-level `then` items only. */
const STATEFUL: ReadonlySet<string> = new Set(["unique", "definedAt"])
const PROPERTIES: ReadonlySet<string> = new Set(CANONICAL_PROPERTIES)
const KNOWN: ReadonlySet<string> = new Set([...ASSERTIONS, ...SUBJECT_KEYS, ...CANONICAL_PROPERTIES])

const error = (message: string, path: readonly (string | number)[]): AssertionDefinitionError =>
  new AssertionDefinitionError(message, path)

const stringMember = (definition: Definition, key: string, context: Context): string | undefined => {
  const value = definition[key]
  if (value === undefined || typeof value === "string") return value
  throw error(`"${key}" must be a string`, [...context.path, key])
}

/** Applies `keys: true`: an object subject becomes the list of its keys. */
const withKeys = (subject: Subject | null): Subject | null =>
  subject !== null && isPlainObject(subject.value) ? { ...subject, value: Object.keys(subject.value) } : subject

const baseSelector = (property: string | undefined, field: string | undefined, keys: boolean): SelectSubject => {
  if (property !== undefined) return (env) => propertySubject(env.node, property, keys)
  if (field === undefined) return (env) => nodeSubject(env.node, keys)
  const path = fieldPath(field)
  return (env) => fieldSubject(env.node, path, keys)
}

const subjectSelector = (definition: Definition, context: Context): SelectSubject => {
  if ("key" in definition) throw error(`"key" is part of the Spectral dialect only`, [...context.path, "key"])
  const property = stringMember(definition, "property", context)
  const field = stringMember(definition, "field", context)
  const keys = definition["keys"] === true
  if (property !== undefined && field !== undefined)
    throw error(`"property" and "field" exclude each other`, context.path)
  if (property !== undefined && !PROPERTIES.has(property))
    throw error(`"property" must be one of ${CANONICAL_PROPERTIES.join(", ")}`, [...context.path, "property"])
  const select = baseSelector(property, field, keys)
  return keys ? (env) => withKeys(select(env)) : select
}

interface Assertions {
  readonly presence: readonly Assertion[]
  readonly others: readonly Assertion[]
}

/** One keyword's assertion, and whether it decides about an absent subject (Spectral's `schema` does). */
const keywordAssertion = (definition: Definition, keyword: AssertionKeyword, context: Context) => {
  if (STATEFUL.has(keyword) && !context.unique)
    throw error(`"${keyword}" is only allowed in a top-level "then" item`, [...context.path, keyword])
  const assertion = KEYWORDS[keyword](definition[keyword], {
    keyword,
    path: [...context.path, keyword],
    nextId: context.nextId,
    message: typeof definition["message"] === "string" ? definition["message"] : undefined,
  })
  const spectralSchema = context.spectral && keyword === "schema"
  return {
    assertion: spectralSchema ? mustExist(assertion) : assertion,
    decides: PRESENCE.has(keyword) || spectralSchema,
  }
}

const compileAssertions = (definition: Definition, context: Context): Assertions => {
  const presence: Assertion[] = []
  const others: Assertion[] = []
  for (const keyword of ASSERTIONS.filter((name) => name in definition)) {
    const { assertion, decides } = keywordAssertion(definition, keyword, context)
    ;(decides ? presence : others).push(assertion)
  }
  return { presence, others }
}

/** The failures of the assertions on one subject; on an absent subject only presence assertions run (D-69). */
const assertOn = (subject: Subject, assertions: Assertions, env: CheckEnv): Failure[] => {
  const failures = assertions.presence.flatMap((assertion) => assertion(subject, env))
  if (subject.value === undefined) return failures
  return [...failures, ...assertions.others.flatMap((assertion) => assertion(subject, env))]
}

const formatFilter = (definition: Definition, context: Context): ((env: CheckEnv) => boolean) => {
  const names = definition["formats"]
  if (names === undefined) return () => true
  if (!Array.isArray(names) || names.length === 0)
    throw error(`"formats" must be a non-empty list`, [...context.path, "formats"])
  const families = new Set<FormatFamily>()
  const formats = new Set<Format>()
  names.forEach((name: unknown, index) => {
    const family = typeof name === "string" ? FAMILIES[name] : undefined
    const format = typeof name === "string" ? FORMATS[name] : undefined
    if (family === undefined && format === undefined)
      throw error(`unknown format or family ${JSON.stringify(name)}`, [...context.path, "formats", index])
    if (family !== undefined) families.add(family)
    if (format !== undefined) formats.add(format)
  })
  return (env) => families.has(env.node.family) || [...formats].some((format) => env.formats?.has(format) === true)
}

/** Joins the results of a check's parts: `null` (not applicable) only when every part is. */
const join = (parts: readonly (readonly Failure[] | null)[]): Failure[] | null => {
  const applicable = parts.filter((part) => part !== null)
  return applicable.length === 0 && parts.length > 0 ? null : applicable.flat()
}

const notPart = (definition: Definition, context: Context): Check | undefined => {
  if (!("not" in definition)) return undefined
  const inner = compileWith(definition["not"], { ...context, unique: false, path: [...context.path, "not"] })
  const text = JSON.stringify(definition["not"])
  return (env) => {
    const failures = inner(env)
    if (failures === null) return null
    return failures.length > 0 ? [] : [fail(`${PROPERTY}must not satisfy ${text}`, [])]
  }
}

/** Canonical property shorthands: `deprecated: true` is `{ property: deprecated, const: true }`. */
const shorthandParts = (definition: Definition, context: Context): Check[] =>
  CANONICAL_PROPERTIES.filter((property) => property in definition).map((property) => {
    const value = definition[property]
    const nested = isPlainObject(value) ? { ...value, property } : { property, const: value }
    return compileWith(nested, { ...context, unique: false, path: [...context.path, property] })
  })

/** Spectral's `schema` on an absent subject: `must exist`. */
const mustExist =
  (assertion: Assertion): Assertion =>
  (subject, env) =>
    subject.value === undefined ? [fail(`${PROPERTY}must exist`, subject.path)] : assertion(subject, env)

/** The node's key as the subject (`key: true`): what Spectral's functions get from a `given` ending in `~`. */
const keySubject = (env: CheckEnv): Subject[] => [
  { value: env.node.key, path: [], atValue: true, raw: env.node.key, keys: false },
]

/** Spectral's lint targets of a check (`field` as Spectral reads it, or the node's key), each a subject. */
const spectralSelector = (definition: Definition, context: Context): ((env: CheckEnv) => Subject[]) => {
  const field = stringMember(definition, "field", context)
  const unsupported = ["property", "keys"].find((key) => key in definition)
  if (unsupported !== undefined)
    throw error(`"${unsupported}" is not part of the Spectral dialect`, [...context.path, unsupported])
  if (definition["key"] === true) {
    if (field !== undefined) throw error(`"key" and "field" exclude each other`, context.path)
    return keySubject
  }
  return (env) =>
    selectField(env.node.value, field).map((target) => ({
      value: target.value,
      path: target.path,
      atValue: true,
      raw: target.value,
      keys: false,
    }))
}

const subjectPart = (definition: Definition, context: Context): Check | undefined => {
  const assertions = compileAssertions(definition, context)
  if (context.spectral) {
    const targets = spectralSelector(definition, context)
    if (assertions.presence.length === 0 && assertions.others.length === 0) return undefined
    return (env) => targets(env).flatMap((subject) => assertOn(subject, assertions, env))
  }
  const select = subjectSelector(definition, context)
  if (assertions.presence.length === 0 && assertions.others.length === 0) return undefined
  return (env) => {
    const subject = select(env)
    return subject === null ? null : assertOn(subject, assertions, env)
  }
}

const withMessage = (check: Check, message: string | undefined): Check =>
  message === undefined
    ? check
    : (env) => check(env)?.map((failure): Failure => ({ message, path: failure.path })) ?? null

const compileWith = (definition: unknown, context: Context): Check => {
  if (!isPlainObject(definition)) throw error("a check must be an object", context.path)
  const unknown = Object.keys(definition).find((key) => !KNOWN.has(key))
  if (unknown !== undefined) throw error(`unknown assertion "${unknown}"`, [...context.path, unknown])
  const parts = [subjectPart(definition, context), notPart(definition, context), ...shorthandParts(definition, context)]
  const checks = parts.filter((part) => part !== undefined)
  if (checks.length === 0) throw error("a check needs at least one assertion", context.path)
  const applies = formatFilter(definition, context)
  const check: Check = (env) => (applies(env) ? join(checks.map((part) => part(env))) : [])
  return withMessage(check, stringMember(definition, "message", context))
}

/** Compiles a check object (a `when` or `then` item of a declarative rule). Throws `AssertionDefinitionError`. */
export const compileCheck = (definition: unknown, options: CheckOptions = {}): Check => {
  let id = 0
  return compileWith(definition, {
    unique: options.unique ?? false,
    path: options.path ?? [],
    nextId: options.nextId ?? (() => id++),
    spectral: options.spectral === true,
  })
}

/** Failures of a node's checks (each `then` item reports its own). */
export const failuresOf = (checks: readonly Check[], env: CheckEnv): Failure[] =>
  checks.flatMap((check) => check(env) ?? [])

/** True when every check passes on the node (a check that does not apply fails: the rule does not apply there). */
export const passes = (checks: readonly Check[], env: CheckEnv): boolean =>
  checks.every((check) => check(env)?.length === 0)
