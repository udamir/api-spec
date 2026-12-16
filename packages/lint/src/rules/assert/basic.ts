// Presence assertions (`defined`, `undefined`, `truthy`, `falsy`, `nonEmpty`: they decide about an absent subject
// themselves) and member assertions (`or`, `xor`, `requireAll`, `mutuallyExclusive`, `mutuallyRequired`: which of the
// named members an object subject holds). A member is present when the object has it as an own member with a value
// other than `undefined` (`null` counts as present).

import { hasOwn, isPlainObject } from "../../core/index.ts"
import { empty, missing, notAllowed, quote, quoteList, typeMismatch, typeName } from "../../native/catalog/messages.ts"
import { capitalized, fail, parentName, subjectName } from "./messages.ts"
import type { Assertion, CheckEnv, Failure, Subject } from "./types.ts"
import type { MEMBER_ASSERTIONS, PRESENCE_ASSERTIONS } from "./vocabulary.ts"

export type PresenceKeyword = (typeof PRESENCE_ASSERTIONS)[number]
export type MemberKeyword = (typeof MEMBER_ASSERTIONS)[number]

/** An empty value: `""`, `[]` or an object without members. */
const isEmptyValue = (value: unknown): boolean =>
  value === "" ||
  (Array.isArray(value) && value.length === 0) ||
  (isPlainObject(value) && Object.keys(value).length === 0)

/** `"info" has no "contact"`; for the node itself, `"get" is missing`. */
const missingFailure = (subject: Subject, env: CheckEnv): Failure => {
  const field = subject.path.at(-1)
  const message =
    field === undefined
      ? `${subjectName(subject, env)} is missing`
      : missing(capitalized(parentName(env, subject.path)), String(field))
  return fail(message, subject.path)
}

/** `"info" has an empty "description"`; for the node itself, `"get" is empty`. */
const emptyFailure = (subject: Subject, env: CheckEnv): Failure => {
  const field = subject.path.at(-1)
  const message =
    field === undefined
      ? `${subjectName(subject, env)} is empty`
      : empty(capitalized(parentName(env, subject.path)), String(field))
  return fail(message, subject.path)
}

/** A value as a message shows it: a primitive as JSON, an object or array by its type (`an object`). */
const shown = (value: unknown): string => (typeof value === "object" && value !== null ? typeName(value) : quote(value))

type Presence = (subject: Subject, env: CheckEnv) => Failure | undefined

const requireDefined: Presence = (subject, env) =>
  subject.value === undefined ? missingFailure(subject, env) : undefined

const forbidDefined: Presence = (subject, env) =>
  subject.value === undefined ? undefined : fail(notAllowed(subjectName(subject, env)), subject.path)

const requireTruthy: Presence = (subject, env) => (subject.value ? undefined : missingFailure(subject, env))

const requireFalsy: Presence = (subject, env) =>
  subject.value
    ? fail(typeMismatch(subjectName(subject, env), shown(subject.value), "a falsy value"), subject.path)
    : undefined

const requireNonEmpty: Presence = (subject, env) => {
  if (subject.value === undefined || subject.value === null) return missingFailure(subject, env)
  return isEmptyValue(subject.value) ? emptyFailure(subject, env) : undefined
}

const requireEmpty: Presence = (subject, env) =>
  subject.value === undefined || subject.value === null || isEmptyValue(subject.value)
    ? undefined
    : fail(`${subjectName(subject, env)} is not empty`, subject.path)

/** Each presence keyword: what `true` and what `false` require. */
const PRESENCE: Readonly<Record<PresenceKeyword, readonly [whenTrue: Presence, whenFalse: Presence]>> = {
  defined: [requireDefined, forbidDefined],
  undefined: [forbidDefined, requireDefined],
  truthy: [requireTruthy, requireFalsy],
  falsy: [requireFalsy, requireTruthy],
  nonEmpty: [requireNonEmpty, requireEmpty],
}

/**
 * `defined: true` (the subject is not `undefined`), `undefined: true` (it is), `truthy: true` (JavaScript truthiness:
 * not `undefined`, `null`, `false`, `0`, `NaN` or `""`), `falsy: true`, `nonEmpty: true` (not `undefined`, `null`,
 * `""`, `[]` or `{}`); `false` asks for the opposite.
 */
export const presenceAssertion = (keyword: PresenceKeyword, enabled: boolean): Assertion => {
  const check = PRESENCE[keyword][enabled ? 0 : 1]
  return (subject, env) => {
    const failure = check(subject, env)
    return failure === undefined ? [] : [failure]
  }
}

const isPresent = (object: Readonly<Record<string, unknown>>, name: string): boolean =>
  hasOwn(object, name) && object[name] !== undefined

/** `<Subject> has neither "a" nor "b"` (two names), `has none of "a", "b" or "c"` (more). */
const noneOf = (subject: string, names: readonly string[]): string =>
  names.length === 2
    ? `${subject} has neither ${quote(names[0])} nor ${quote(names[1])}`
    : `${subject} has none of ${quoteList(names)}`

/** `<Subject> has both "a" and "b"` (two names), `has "a", "b" and "c"; only one is allowed` (more). */
const severalOf = (subject: string, present: readonly string[]): string =>
  present.length === 2
    ? `${subject} has both ${quote(present[0])} and ${quote(present[1])}`
    : `${subject} has ${quoteList(present, "and")}; only one is allowed`

/** What a member assertion sees: the subject's name, the named members it has and lacks, and where it is. */
interface Members {
  readonly name: string
  readonly present: readonly string[]
  readonly absent: readonly string[]
  readonly path: Subject["path"]
}

type MemberCheck = (members: Members) => Failure[]

const MEMBERS: Readonly<Record<MemberKeyword, MemberCheck>> = {
  or: ({ name, present, absent, path }) => (present.length > 0 ? [] : [fail(noneOf(name, absent), path)]),
  xor: ({ name, present, absent, path }) => {
    if (present.length === 0) return [fail(noneOf(name, absent), path)]
    return present.length > 1 ? [fail(severalOf(name, present), path)] : []
  },
  requireAll: ({ name, absent, path }) => absent.map((member) => fail(missing(name, member), [...path, member])),
  mutuallyExclusive: ({ name, present, path }) => (present.length > 1 ? [fail(severalOf(name, present), path)] : []),
  mutuallyRequired: ({ name, present, absent, path }) =>
    present.length > 0 && absent.length > 0
      ? [fail(`${name} has ${quoteList(present, "and")} without ${quoteList(absent, "and")}`, path)]
      : [],
}

/**
 * The member assertions on an object subject: `or` (at least one of the names present), `xor` (exactly one),
 * `requireAll` (every one, reported at each missing member), `mutuallyExclusive` (at most one), `mutuallyRequired`
 * (all or none). A subject that is not an object fails.
 */
export const memberAssertion = (keyword: MemberKeyword, names: readonly string[]): Assertion => {
  const check = MEMBERS[keyword]
  return (subject, env) => {
    const name = subjectName(subject, env)
    const { value } = subject
    if (!isPlainObject(value)) return [fail(typeMismatch(name, typeName(value), "an object"), subject.path)]
    const present = names.filter((member) => isPresent(value, member))
    const absent = names.filter((member) => !isPresent(value, member))
    return check({ name, present, absent, path: subject.path })
  }
}
