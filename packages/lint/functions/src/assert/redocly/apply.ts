// How Redocly applies a definition's assertions to a node (Redocly CLI 2.87.0 `rules/common/assertions/utils.ts`,
// MIT): the assertions in Redocly's table order and then plugin functions, checked against the subject (key
// assertions without `property`, value assertions with one), each run on a property's value (a `$ref` followed; `ref`
// reads the value as written at the raw location) or on the keys of the node, and the key locators.

import { asserts, buildAssertCustomFunction, RUN_ON_KEYS, RUN_ON_VALUES, type CustomFunction } from "./asserts.ts"
import type { AssertionContext, AssertionDefinition, AssertionFn, AssertResult, AssertToApply } from "./types.ts"
import { isPlainObject, keysOf, memberOf, regexFromString } from "./utils.ts"

/** A configurable rule Redocly rejects, with Redocly's message. */
export class RedoclyAssertionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "RedoclyAssertionError"
  }
}

/** Plugin assertion functions by `<plugin id>/<name>`, in the order Redocly registers them. */
export type CustomAssertions = ReadonlyMap<string, CustomFunction>

/** Redocly's `getAssertsToApply`: throws when an assertion does not fit the subject. */
export const getAssertsToApply = (
  definition: AssertionDefinition,
  assertionId: string,
  custom: CustomAssertions = new Map(),
): AssertToApply[] => {
  const functions: [string, AssertionFn][] = [
    ...Object.entries(asserts),
    ...[...custom].map(([name, fn]): [string, AssertionFn] => [name, buildAssertCustomFunction(fn)]),
  ]
  const list = functions
    .filter(([name]) => definition.assertions[name] !== undefined)
    .map(([name, fn]): AssertToApply => ({
      name,
      conditions: definition.assertions[name],
      runsOnKeys: RUN_ON_KEYS.has(name),
      runsOnValues: RUN_ON_VALUES.has(name),
      fn,
    }))
  const onValues = list.find((item) => item.runsOnValues && !item.runsOnKeys)
  const onKeys = list.find((item) => item.runsOnKeys && !item.runsOnValues)
  const property = definition.subject.property
  if (onValues !== undefined && !property)
    throw new RedoclyAssertionError(
      `${assertionId}: The '${onValues.name}' assertion can't be used on all keys. Please provide a single property.`,
    )
  if (onKeys !== undefined && property)
    throw new RedoclyAssertionError(
      `${assertionId}: The '${onKeys.name}' assertion can't be used on properties. Please remove the 'property' key.`,
    )
  return list
}

/** The properties a definition names (`property`: one or a list). */
export const propertiesOf = (definition: AssertionDefinition): string[] => {
  const property = definition.subject.property
  const list: readonly unknown[] = Array.isArray(property) ? property : [property]
  return list.filter((item) => Boolean(item)).map(String)
}

const isRef = (value: unknown): boolean => isPlainObject(value) && typeof value["$ref"] === "string"

/** Redocly's `runAssertion`: one assertion on a property of the node, or on its keys. */
export const runAssertion = (assert: AssertToApply, ctx: AssertionContext, property?: string): AssertResult[] => {
  const base = assert.name === "ref" ? ctx.rawLocation : ctx.location
  if (property) {
    const written = memberOf(ctx.node, property)
    const value = isRef(written) ? ctx.resolve(written)?.node : written
    return assert.fn(value, assert.conditions, {
      ...ctx,
      baseLocation: base.child(property),
      rawValue: memberOf(ctx.rawNode, property),
    })
  }
  const keys = Array.isArray(ctx.node) ? ctx.node : keysOf(ctx.node)
  return assert.fn(keys, assert.conditions, { ...ctx, rawValue: ctx.rawNode, baseLocation: base })
}

/** Redocly's `applyAssertions`: every assertion on every property. */
export const applyAssertions = (
  definition: AssertionDefinition,
  list: readonly AssertToApply[],
  ctx: AssertionContext,
): AssertResult[] => {
  const properties = propertiesOf(definition)
  return list.flatMap((assert) =>
    properties.length === 0
      ? runAssertion(assert, ctx)
      : properties.flatMap((property) => runAssertion(assert, ctx, property)),
  )
}

export type KeyPredicate = (key: string | number) => boolean

/** Redocly's `getPredicatesFromLocators` (`filterInParentKeys` compares the listed values with the key as a string). */
export const keyPredicates = (subject: AssertionDefinition["subject"]): KeyPredicate[] => {
  const { filterInParentKeys: filterIn, filterOutParentKeys: filterOut, matchParentKeys: match } = subject
  const predicates: KeyPredicate[] = []
  if (typeof match === "string" && match !== "") {
    const regex = regexFromString(match)
    predicates.push((key) => regex.test(key.toString()))
  }
  if (Array.isArray(filterIn)) predicates.push((key) => filterIn.includes(key.toString()))
  if (Array.isArray(filterOut)) predicates.push((key) => !filterOut.includes(key.toString()))
  return predicates
}
