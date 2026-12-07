// Redocly CLI 2.87.0's unit tests of its assertions (`rules/common/assertions/__tests__/{asserts,utils,index}.test.ts`,
// recorded by `scripts/convert/redocly-assertion-tests.ts`): every call of an assertion function or helper replayed on
// the port with the block's expectation. The tests of Redocly's visitor structures are counted, not replayed (the
// port has no visitors; their `where` semantics are covered by the end-to-end cases in `src/config`).

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { RedoclyAssertionError, runAssertion } from "../../../../src/rules/assert/redocly/apply.ts"
import {
  asserts,
  buildAssertCustomFunction,
  type CustomFunction,
} from "../../../../src/rules/assert/redocly/asserts.ts"
import { Location } from "../../../../src/rules/assert/redocly/location.ts"
import { redoclyRule } from "../../../../src/rules/assert/redocly/rule.ts"
import type { AssertionContext, AssertResult } from "../../../../src/rules/assert/redocly/types.ts"
import { getIntersectionLength, isOrdered } from "../../../../src/rules/assert/redocly/utils.ts"

interface Case {
  readonly test: string
  readonly call: { readonly kind: string; readonly name?: string; readonly custom?: boolean; readonly args: unknown }
  readonly expect: {
    readonly equal?: unknown
    readonly json?: unknown
    readonly truthy?: boolean
    readonly throws?: string
  }
}

const FIXTURE = join(import.meta.dirname, "../../fixtures/redocly-assertions/unit.json")
const suite = JSON.parse(readFileSync(FIXTURE, "utf8")) as {
  readonly files: readonly string[]
  readonly snapshots: readonly string[]
  readonly cases: readonly Case[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The recorded JSON form back to values: locations, `resolve` functions, `undefined`. */
const revive = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(revive)
  if (!isRecord(value)) return value
  if (value["$undefined"] === true) return undefined
  const location = value["$location"]
  if (isRecord(location)) {
    const source = typeof location["source"] === "string" ? location["source"] : ""
    const revived = new Location({ absoluteRef: source }, String(location["pointer"]))
    return location["reportOnKey"] === true ? revived.key() : revived
  }
  if ("$resolve" in value) {
    const resolved = revive(value["$resolve"])
    return () => resolved
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, revive(item)]))
}

/** A result in the recorded JSON form. */
const recorded = (value: unknown): unknown => {
  if (value instanceof Location)
    return {
      $location: {
        source: value.source.absoluteRef === "" ? null : value.source.absoluteRef,
        pointer: value.pointer,
        reportOnKey: value.reportOnKey === true,
      },
    }
  if (Array.isArray(value)) return value.map(recorded)
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, recorded(item)])) : value
}

/** Redocly's JSON of results (`JSON.stringify` of a location: its pointer, `reportOnKey` when set). */
const json = (results: readonly AssertResult[]): unknown =>
  results.map((result) => ({
    message: result.message,
    location: {
      pointer: result.location?.pointer,
      ...(result.location?.reportOnKey === true ? { reportOnKey: true } : {}),
    },
  }))

/** The test's own custom function (`asserts.test.ts`, "function"). */
const customFn: CustomFunction = (value, options, ctx) => {
  const word = isRecord(options) ? options["word"] : undefined
  return Array.isArray(value) && value[0] === word
    ? [{ message: `First value should be ${String(word)}`, location: ctx.baseLocation.key() }]
    : []
}

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const callAssert = (call: Case["call"]): unknown => {
  const [value, condition, ctx] = listOf(revive(call.args))
  const name = call.name ?? ""
  const fn = call.custom === true ? buildAssertCustomFunction(customFn) : asserts[name]
  if (fn === undefined || !isRecord(ctx) || !(ctx["baseLocation"] instanceof Location))
    throw new Error(`bad call ${name}`)
  return fn(value, condition, { ...ctx, baseLocation: ctx["baseLocation"] })
}

const callRunAssertion = (args: unknown): AssertResult[] => {
  const revived = revive(args)
  if (!isRecord(revived) || !isRecord(revived["assert"]) || !isRecord(revived["ctx"])) throw new Error("bad call")
  const { name, conditions, runsOnKeys, runsOnValues } = revived["assert"]
  const fn = asserts[String(name)]
  if (fn === undefined) throw new Error(`unknown ${String(name)}`)
  const assert = {
    name: String(name),
    conditions,
    runsOnKeys: runsOnKeys === true,
    runsOnValues: runsOnValues === true,
    fn,
  }
  const ctx = { ...revived["ctx"], resolve: () => undefined } as unknown as AssertionContext
  const property = revived["assertionProperty"]
  return runAssertion(assert, ctx, typeof property === "string" ? property : undefined)
}

/** Builds a configurable rule the way Redocly builds its visitors. */
const build = (id: string, definition: unknown): void => {
  redoclyRule({ id, definition, versions: ["oas3_0"] })
}

const callBuild = (call: Case["call"]): void => {
  const args = revive(call.args)
  if (call.kind === "buildSubjectVisitor") {
    const [id, assertion] = listOf(args)
    build(String(id), assertion)
    return
  }
  const definitions = call.kind === "Assertions" && isRecord(args) ? Object.values(args) : [args]
  for (const definition of definitions) build(String(isRecord(definition) ? definition["assertionId"] : ""), definition)
}

const run = (call: Case["call"]): unknown => {
  switch (call.kind) {
    case "assert":
      return callAssert(call)
    case "intersection":
      return getIntersectionLength(...(listOf(call.args) as [unknown[], unknown[]]))
    case "isOrdered":
      return isOrdered(...(listOf(call.args) as [unknown, string]))
    case "runAssertion":
      return callRunAssertion(call.args)
    default:
      return callBuild(call)
  }
}

describe("Redocly's assertion unit tests", () => {
  it.each(suite.cases.map((item, index) => [`${String(index)} ${item.test}`, item] as const))("%s", (_name, item) => {
    const { expect: expected, call } = item
    if (expected.throws !== undefined) {
      expect(() => run(call)).toThrow(expected.throws)
      if (call.kind !== "assert") expect(() => run(call)).toThrow(RedoclyAssertionError)
      return
    }
    const actual = run(call)
    if (expected.truthy !== undefined) expect(Boolean(actual)).toBe(expected.truthy)
    else if (expected.json !== undefined) expect(json(listOf(actual) as AssertResult[])).toEqual(expected.json)
    else expect(recorded(actual)).toEqual(expected.equal)
  })

  it("covers Redocly's tests", () => {
    expect(suite.files).toEqual(["asserts.test.ts", "utils.test.ts", "index.test.ts"])
    expect(suite.cases.length).toBe(177)
    expect(suite.snapshots.length).toBe(3)
  })
})
