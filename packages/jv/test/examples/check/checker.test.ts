// Edges of the example checkers: schemas that are not in the document, roots that are not objects, Redocly's broken
// references and followed cycles, its request/response context walk, the copy's corner cases.

import { describe, expect, it } from "vite-plus/test"
import { closedCopy } from "../../../src/examples/check/closed-objects.ts"
import { scopedMemberProblems } from "../../../src/examples/check/scoped-members.ts"
import type { ExampleItem } from "../../../src/examples/types.ts"
import { exampleValidator } from "../../../src/examples/validator.ts"

const oas30 = (schemas: unknown): object => ({
  openapi: "3.0.3",
  info: { title: "T", version: "1" },
  paths: {},
  components: { schemas },
})

const none = () => []

const item = (schema: string, value: unknown, extra: Partial<ExampleItem> = {}): ExampleItem => ({
  schema,
  value,
  at: ["x"],
  scope: null,
  member: "example",
  ...extra,
})

describe("example checkers", () => {
  const doc = oas30({
    S: { type: "string" },
    Cycle: { type: "object", properties: { next: { $ref: "#/components/schemas/Cycle" } } },
  })

  it("validate nothing for a schema that is not in the document or a root that is not an object", () => {
    const missing = item("/nope", 1)
    expect(exampleValidator(doc, { semantics: "native", version: "oas3_0", schemas: none }).validate(missing)).toEqual(
      [],
    )
    const redocly = exampleValidator(doc, { semantics: "redocly", version: "oas3_0", closed: true, schemas: none })
    expect(redocly.validate(missing)).toEqual([])
    const primitive = exampleValidator(1, { semantics: "native", version: "oas3_0" })
    expect([primitive.validate(missing), primitive.itemsAt("oas:Schema", {}, [], null)]).toEqual([[], []])
    expect(primitive.validateSite("oas:Schema", { example: 1 }, [], null)).toEqual([])
    expect([primitive.semantics, primitive.version]).toEqual(["native", "oas3_0"])
  })

  it("Redocly: references that do not resolve are not validated; cycles are followed", () => {
    const broken = oas30({ B: { $ref: "#/components/schemas/Gone" } })
    const check = exampleValidator(broken, { semantics: "redocly", version: "oas3_0", closed: true, schemas: none })
    expect(check.validate(item("/components/schemas/B", 1, { allErrors: true }))).toEqual([])
    const cycle = exampleValidator(doc, { semantics: "redocly", version: "oas3_0", closed: true, schemas: none })
    expect(cycle.validate(item("/components/schemas/Cycle", { next: { next: 1 } }))).toEqual([
      {
        path: ["x", "next", "next"],
        message: "Example value must conform to the schema: `next` property type must be object.",
        onKey: false,
        kind: "invalid",
      },
    ])
  })

  it("Redocly: a schema that does not compile is reported at the schema; the composite error is dropped", () => {
    const bad = oas30({
      D: { discriminator: { propertyName: "k" }, properties: { k: { type: "string" } } },
      M: { type: "string", pattern: "(" },
    })
    const redocly = exampleValidator(bad, { semantics: "redocly", version: "oas3_1", schemas: none })
    expect(redocly.validate(item("/components/schemas/D", { k: "a" }))).toEqual([])
    const errored = redocly.validate(item("/components/schemas/M", "x", { erroredAt: ["here"] }))
    expect(errored).toEqual([expect.objectContaining({ path: ["here"], kind: "errored" })])
    expect(errored[0]?.message).toMatch(/^Example validation errored: .*\.$/)
    expect(redocly.validate(item("/components/schemas/M", "x"))[0]?.path).toEqual(["components", "schemas", "M"])
  })

  it("request and response members below arrays and allOf; deep values stop", () => {
    const root = {
      s: {
        type: "array",
        items: { allOf: [{ properties: { id: { readOnly: true }, n: { $ref: "#/n" } } }, { $ref: "#/missing" }, 1] },
      },
      n: { properties: { w: { writeOnly: true } } },
      t: 1,
    }
    expect(scopedMemberProblems(root, root.s, [{ id: 1, n: { w: 1 } }, 2], "request")).toEqual([
      { path: ["0", "id"], message: "`id` property must NOT be present in request context", onKey: false },
    ])
    expect(scopedMemberProblems(root, root.s, [{ id: 1, n: { w: 1 } }], "response")).toEqual([
      { path: ["0", "n", "w"], message: "`w` property must NOT be present in response context", onKey: false },
    ])
    expect(scopedMemberProblems(root, root.t, [1], "response")).toEqual([])
    const deep: { a?: unknown } = {}
    let cursor: { a?: unknown } = deep
    for (let i = 0; i < 70; i++) cursor = cursor.a = {}
    const looping = { properties: { a: { $ref: "#/l" } } }
    expect(scopedMemberProblems({ l: looping }, looping, deep, "request")).toEqual([])
    expect(scopedMemberProblems(root, root.s, [], null)).toEqual([])
    expect(scopedMemberProblems(1, { $ref: "#/x" }, { a: 1 }, "request")).toEqual([])
  })

  it("the copy: a primitive root, schemas that are not objects, `not` references, open copies once", () => {
    expect(closedCopy(1, [], { closed: true, draft4: false })).toEqual({ "x-aspec-open": [] })
    const root = {
      A: { properties: { a: {} } },
      B: { allOf: [{ $ref: "#/A" }], not: { $ref: "#/A" }, anyOf: [{ $ref: "#/C" }, { $ref: "#/A" }] },
      C: { type: "string" },
      D: true,
    }
    const nodes = ["A", "B", "C", "D"].map((key) => ({ path: [key], value: undefined }))
    const copy = closedCopy(root, nodes, { closed: true, draft4: true })
    expect(copy["x-aspec-open"]).toEqual([{ properties: { a: {} } }])
    expect(copy["B"]).toEqual({
      allOf: [{ $ref: "#/x-aspec-open/0" }],
      not: { $ref: "#/x-aspec-open/0" },
      anyOf: [{ $ref: "#/C" }, { $ref: "#/x-aspec-open/0" }],
    })
  })
})
