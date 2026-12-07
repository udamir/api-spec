import type { SuppressionDirective } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { brief, fn, memoryBundle, memoryDocument, ruleset, spectralRule, thenClause } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"

const SOURCE = "/protos/shop/v1/shop.proto"

const data = {
  protoapi: "0.1.0",
  components: { messages: { "shop.v1.Pet": { fields: { name: { type: "string" }, id: { type: "int64" } } } } },
}

const at = (path: string[], message = "m") => ({ message, path })

const reporter = fn("reporter", () => [
  at(["components", "messages", "shop.v1.Pet"]),
  at(["components", "messages", "shop.v1.Pet", "fields", "name"]),
  at(["components", "messages", "shop.v1.Pet", "fields", "id"]),
])

const throwing = fn("throwing", () => {
  throw new Error("x")
})

const run = async (directives: SuppressionDirective[], extra: Record<string, unknown> = {}) => {
  const entry = memoryDocument(SOURCE, data, { directives, extra })
  const set = ruleset([
    spectralRule("field-lower-snake-case", "$", [thenClause(reporter)], { aliases: ["FIELD_LOWER_SNAKE_CASE"] }),
    spectralRule("broken", "$", [thenClause(throwing)]),
  ])
  return brief(await lint(await memoryBundle(entry), set))
}

const MESSAGE = "components/messages/shop.v1.Pet"
const NAME = `${MESSAGE}/fields/name`
const ID = `${MESSAGE}/fields/id`

describe("suppressions", () => {
  it("keeps everything without directives", async () => {
    expect(await run([])).toEqual([
      `rule-error 0  Rule "broken": Function "throwing" threw an exception: x @${SOURCE}`,
      `field-lower-snake-case 1 ${MESSAGE} m @${SOURCE}`,
      `field-lower-snake-case 1 ${ID} m @${SOURCE}`,
      `field-lower-snake-case 1 ${NAME} m @${SOURCE}`,
    ])
  })

  it("suppresses by rule name or alias, at the path or below it when cascading", async () => {
    const message = ["components", "messages", "shop.v1.Pet"]
    expect(await run([{ path: message, rules: ["FIELD_LOWER_SNAKE_CASE"], cascade: true }])).toEqual([
      `rule-error 0  Rule "broken": Function "throwing" threw an exception: x @${SOURCE}`,
    ])
    expect(await run([{ path: message, rules: ["field-lower-snake-case"], cascade: false }])).toEqual([
      `rule-error 0  Rule "broken": Function "throwing" threw an exception: x @${SOURCE}`,
      `field-lower-snake-case 1 ${ID} m @${SOURCE}`,
      `field-lower-snake-case 1 ${NAME} m @${SOURCE}`,
    ])
    expect(await run([{ path: [...message, "fields", "id"], rules: ["OTHER"], cascade: true }])).toHaveLength(4)
  })

  it("reports a catalog rule's result code and suppresses it by code or canonical id", async () => {
    const coded = async (rules: string[]) => {
      const entry = memoryDocument(SOURCE, data, { directives: [{ path: [], rules, cascade: true }] })
      const extra = { code: "oas3-unused-component", canonical: "no-unused-components" }
      const set = ruleset([spectralRule("oas3-unused-component#2", "$", [thenClause(reporter)], extra)])
      return brief(await lint(await memoryBundle(entry), set))
    }
    expect(await coded(["OTHER"])).toEqual([
      `oas3-unused-component 1 ${MESSAGE} m @${SOURCE}`,
      `oas3-unused-component 1 ${ID} m @${SOURCE}`,
      `oas3-unused-component 1 ${NAME} m @${SOURCE}`,
    ])
    expect(await coded(["oas3-unused-component"])).toEqual([])
    expect(await coded(["no-unused-components"])).toEqual([])
  })

  it("suppresses every rule but rule errors with an empty rule list, and rule errors only by their code", async () => {
    expect(await run([{ path: [], rules: [], cascade: true }])).toEqual([
      `rule-error 0  Rule "broken": Function "throwing" threw an exception: x @${SOURCE}`,
    ])
    expect(await run([{ path: [], rules: ["rule-error"], cascade: true }])).toHaveLength(3)
  })

  it("drops rule results outside a module's own files, keeping rule errors (D-08)", async () => {
    const own = { isOwnSource: (source: string | null | undefined) => source === "/elsewhere.proto" }
    expect(await run([], own)).toEqual([
      `rule-error 0  Rule "broken": Function "throwing" threw an exception: x @${SOURCE}`,
    ])
    const all = { isOwnSource: () => true }
    expect(await run([], all)).toHaveLength(4)
  })

  it("applies directives only to results in the entry document", async () => {
    const entry = memoryDocument(
      "/api/openapi.json",
      { a: { $ref: "pet.json" } },
      {
        directives: [{ path: [], rules: [], cascade: true }],
      },
    )
    const bundled = await memoryBundle(entry, { "/api/pet.json": { name: 1 } })
    const set = ruleset([spectralRule("r", "$.a.name", [thenClause(fn("f", () => [{ message: "m" }]))])])
    expect(brief(await lint(bundled, set))).toEqual(["r 1 name m @/api/pet.json"])
  })
})
