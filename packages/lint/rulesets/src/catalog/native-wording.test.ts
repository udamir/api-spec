import type { FunctionContext, Rule, RuleFunction } from "@fast-lint/core"
import { messageStyleProblems } from "@fast-lint/functions/native"
import { describe, expect, it } from "vite-plus/test"
import { loadCatalog } from "./load.ts"
import { NATIVE_WORDING, nativeWorded, oneClause } from "./native-wording.ts"
import { SPECTRAL_VARIANTS } from "./spectral.ts"

const catalog = await loadCatalog(["api"])

/** The Spectral aliases of the rules whose native profile runs the Spectral implementation. */
const spectralOnly = [...catalog.rules.values()]
  .filter((rule) => rule.implementations.native === "none" || Object.hasOwn(SPECTRAL_VARIANTS, rule.id))
  .flatMap((rule) => rule.aliases.filter((alias) => alias.vendor === "spectral").map((alias) => alias.id))

/** A template with sample values in its placeholders, as a result would show it. */
const rendered = (template: string): string =>
  template
    .replaceAll('#{{print("value")}}', '"sample"')
    .replaceAll("{{property}}", "host")
    .replaceAll("{{error}}", "Detail")

const context = {} as FunctionContext

const CLAUSE = { function: () => undefined, functionName: "f", field: "email" }

const rule = (fn: RuleFunction): Rule => ({
  type: "spectral",
  name: "r",
  description: null,
  message: "{{error}}",
  severity: 1,
  recommended: true,
  formats: null,
  documentationUrl: null,
  given: [],
  // oxlint-disable-next-line unicorn/no-thenable -- a Spectral IR rule's clauses
  then: [{ function: fn, functionName: "f" }],
  resolved: true,
})

const run = async (worded: Rule, input: unknown): Promise<unknown> =>
  worded.type === "spectral" ? worded.then[0]?.function(input, null, context) : undefined

describe("native wording of Spectral-only rules", () => {
  it("covers every Spectral alias of the rules whose native profile is Spectral's implementation", () => {
    expect(Object.keys(NATIVE_WORDING).sort()).toEqual([...new Set(spectralOnly)].sort())
  })

  it("follows the style guide", () => {
    const broken = Object.entries(NATIVE_WORDING).flatMap(([id, { message }]) =>
      messageStyleProblems(rendered(message)).map((problem) => `${id}: ${problem}`),
    )
    expect(broken).toEqual([])
  })

  it("rewords the functions' texts", () => {
    const { error: parameters } = NATIVE_WORDING["asyncapi-channel-parameters"] ?? {}
    const { error: discriminator } = NATIVE_WORDING["oas2-discriminator"] ?? {}
    expect(
      [
        `Not all channel's parameters are described with "parameters" object. Missed: a.`,
        `Not all channel's parameters are described with "parameters" object. Missed: a, b.`,
        `Channel's "parameters" object has redundant defined "c" parameter.`,
        "Something else.",
      ].map((text) => parameters?.(text, CLAUSE)),
    ).toEqual([
      'Channel parameter "a" is not defined in "parameters"',
      'Channel parameters "a" and "b" are not defined in "parameters"',
      'Channel parameter "c" is not used in the address',
      "Something else",
    ])
    expect(
      [
        "The discriminator property must be defined in this schema.",
        "The discriminator property must be in the required property list.",
        "Other.",
      ].map((text) => discriminator?.(text, CLAUSE)),
    ).toEqual([
      'Discriminator property is not defined in the schema\'s "properties"',
      'Discriminator property is not in the schema\'s "required" list',
      "Other",
    ])
    expect(oneClause(" One. Two sentences. ")).toBe("One; two sentences")
    expect(NATIVE_WORDING["contact-properties"]?.error?.("x", CLAUSE)).toBe('Contact has no "email"')
  })

  it("keeps a rule without wording, and the functions' validator and memo key", async () => {
    const fn: RuleFunction = Object.assign(() => [{ message: "A. B." }], {
      validator: () => undefined,
      memoKey: () => "",
    })
    const plain = rule(fn)
    expect(nativeWorded(plain, "unknown")).toBe(plain)
    expect(nativeWorded({ ...plain, type: "native" } as unknown as Rule, "asyncapi-payload").type).toBe("native")
    const worded = nativeWorded(plain, "asyncapi-payload")
    expect(nativeWorded(plain, "asyncapi-payload")).toBe(worded)
    expect(worded.message).toBe("Payload is not a valid schema: {{error}}")
    expect(await run(worded, 1)).toEqual([{ message: "A; b" }])
    const clause = worded.type === "spectral" ? worded.then[0]?.function : undefined
    expect([clause?.validator, clause?.memoKey]).toEqual([fn.validator, fn.memoKey])
    const other = rule(fn)
    const items = nativeWorded(other, "array-items")
    expect(items.message).toBe('Schema of type "array" has no "items"')
    expect(items.type === "spectral" && other.type === "spectral" && items.then === other.then).toBe(true)
  })

  it("rewords asynchronous and empty results, and functions without a validator", async () => {
    const asynchronous = nativeWorded(
      rule(async () => [{ message: "Late." }]),
      "asyncapi-payload",
    )
    expect(await run(asynchronous, 1)).toEqual([{ message: "Late" }])
    const empty = nativeWorded(
      rule(() => undefined),
      "asyncapi-payload",
    )
    expect(await run(empty, 1)).toBeUndefined()
    const clause = empty.type === "spectral" ? empty.then[0]?.function : undefined
    expect([clause?.validator, clause?.memoKey]).toEqual([undefined, undefined])
  })
})
