// Presence assertions (`defined`, `undefined`, `truthy`, `falsy`, `nonEmpty`), which decide about an absent subject
// themselves, and member assertions over an object subject (`or`, `xor` as Spectral's; `requireAll`,
// `mutuallyExclusive`, `mutuallyRequired` from Redocly's assertion set). Spectral's messages where Spectral has the check.

import { isObject } from "../../core/index.ts"
import { fail, PROPERTY, quotedList } from "./messages.ts"
import type { Assertion, Failure, Subject } from "./types.ts"
import type { MEMBER_ASSERTIONS, PRESENCE_ASSERTIONS } from "./vocabulary.ts"

export type PresenceKeyword = (typeof PRESENCE_ASSERTIONS)[number]
export type MemberKeyword = (typeof MEMBER_ASSERTIONS)[number]

const presence =
  (test: (value: unknown) => boolean, message: string): Assertion =>
  (subject) =>
    test(subject.value) ? [] : [fail(`${PROPERTY}${message}`, subject.path)]

const isDefined = (value: unknown): boolean => value !== undefined
const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)

const DEFINED = presence(isDefined, "must be defined")
const UNDEFINED = presence((value) => !isDefined(value), "must be undefined")
const TRUTHY = presence((value) => Boolean(value), "must be truthy")
const FALSY = presence((value) => !value, "must be falsy")
const NON_EMPTY = presence((value) => !isEmpty(value), "must not be empty")
const EMPTY = presence(isEmpty, "must be empty")

const PRESENCE: Readonly<Record<PresenceKeyword, readonly [Assertion, Assertion]>> = {
  defined: [DEFINED, UNDEFINED],
  undefined: [UNDEFINED, DEFINED],
  truthy: [TRUTHY, FALSY],
  falsy: [FALSY, TRUTHY],
  nonEmpty: [NON_EMPTY, EMPTY],
}

/** Presence assertions by keyword and value (`defined: false` is `undefined: true`). */
export const presenceAssertion = (keyword: PresenceKeyword, enabled: boolean): Assertion =>
  PRESENCE[keyword][enabled ? 0 : 1]

const present = (value: object, names: readonly string[]): string[] =>
  Object.keys(value).filter((key) => names.includes(key))

/** Spectral's `or`/`xor` message for no defined property. */
const noneDefined = (names: readonly string[]): string =>
  names.length > 4
    ? `At least one of ${quotedList(names.slice(0, 3), " or ")} or ${names.length - 3} other properties must be defined`
    : `At least one of ${quotedList(names, " or ")} must be defined`

type MemberCheck = (subject: Subject, names: readonly string[], found: readonly string[]) => readonly Failure[]

const MEMBER_CHECKS: Readonly<Record<MemberKeyword, MemberCheck>> = {
  or: (subject, names, found) => (found.length === 0 ? [fail(noneDefined(names), subject.path)] : []),
  xor: (subject, names, found) => {
    if (found.length === 0) return [fail(noneDefined(names), subject.path)]
    return found.length > 1 ? [fail(`Just one of ${quotedList(found, " and ")} must be defined`, subject.path)] : []
  },
  requireAll: (subject, names, found) =>
    names
      .filter((name) => !found.includes(name))
      .map((name) => fail(`${PROPERTY}must be defined`, [...subject.path, name])),
  mutuallyExclusive: (subject, _names, found) =>
    found.length > 1 ? [fail(`${quotedList(found, " and ")} must not be defined together`, subject.path)] : [],
  mutuallyRequired: (subject, names, found) =>
    found.length > 0 && found.length < names.length
      ? [fail(`All or none of ${quotedList(names, ", ")} must be defined`, subject.path)]
      : [],
}

/** A member assertion over the subject object; a subject that is not an object passes (Spectral's input check). */
export const memberAssertion = (keyword: MemberKeyword, names: readonly string[]): Assertion => {
  const check = MEMBER_CHECKS[keyword]
  return (subject) => (isObject(subject.value) ? check(subject, names, present(subject.value, names)) : [])
}
