import { describe, expect, it } from "vite-plus/test"
import { oas30, REDOCLY, run } from "../../../test/native-c4c-support.ts"
import { noIllogicalCompositionKeywords as rule } from "./composition.ts"

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const at = (name: string) => `/components/schemas/${name}`

describe("no-illogical-composition-keywords: member counts, empty, duplicate and inline members", () => {
  it("allOf", () => {
    const doc = oas30({
      Disc: { type: "object", discriminator: { propertyName: "k" } },
      A: { allOf: [] },
      B: { allOf: [{ type: "string" }] },
      C: { allOf: [ref("Disc")] },
      D: { allOf: [{}, { type: "string" }, { type: "string" }] },
      E: { allOf: [{ type: "string" }], description: "kept" },
      F: { allOf: "x" },
    })
    expect(run(rule, doc)).toEqual([
      `${at("A")}/allOf \`allOf\` should have at least two schemas. (key)`,
      `${at("B")}/allOf \`allOf\` should have at least two schemas. Use the schema directly instead. (key)`,
      `${at("D")}/allOf/0 Schema in \`allOf\` is empty, so it matches any value.`,
      `${at("D")}/allOf/2 Schema in \`allOf\` duplicates the schema at position 2.`,
    ])
  })

  it("anyOf and oneOf with and without a discriminator", () => {
    const doc = oas30({
      X: { type: "object", title: "X", properties: { k: { type: "string" } }, required: ["k"] },
      A: { anyOf: [{ type: "string" }] },
      B: { anyOf: [ref("X"), { type: "integer", minimum: 1 }], discriminator: { propertyName: "k" } },
      C: { oneOf: [ref("X"), { $id: "y", type: "object" }], discriminator: { propertyName: "k" } },
      D: { oneOf: [] },
    })
    expect(run(rule, doc)).toEqual([
      `${at("A")}/anyOf \`anyOf\` should have at least two schemas. Use the schema directly instead. (key)`,
      `${at("B")}/anyOf/1 Schema in \`anyOf\` is inline, so the \`discriminator\` cannot select it. Use a \`$ref\` to a named schema.`,
      `${at("C")}/oneOf Schemas in \`oneOf\` must be mutually exclusive. Found overlapping schemas: \`#/components/schemas/X\` and schema at position 2. Declare \`k\` in every schema and add it to \`required\`; the \`discriminator\` cannot read a property a value may omit. (key)`,
      `${at("D")}/oneOf \`oneOf\` should have at least two schemas. (key)`,
    ])
  })
})

const overlap = (members: unknown[], extra: Record<string, unknown> = {}, schemas: Record<string, unknown> = {}) =>
  run(rule, oas30({ ...schemas, O: { oneOf: members, ...extra } }))

const message = (left: string, right: string, reason: string) =>
  `${at("O")}/oneOf Schemas in \`oneOf\` must be mutually exclusive. Found overlapping schemas: ${left} and ${right}. ${reason} (key)`

const writtenS = (path: readonly unknown[]) =>
  path.join("/") === "components/schemas/O/oneOf/0" ? { source: "a.yaml", path: [], ref: "./s.yaml" } : undefined

describe("no-illogical-composition-keywords: oneOf members that overlap", () => {
  it("nullable parent and member", () => {
    expect(overlap([{ type: "string", nullable: true }, { type: "integer" }], { nullable: true })).toEqual([
      `${at("O")}/oneOf The schema and a schema in \`oneOf\` both accept \`null\`, so nothing decides which one applies to a null value. (key)`,
    ])
  })

  it("values, null, types and integer meeting number", () => {
    expect(overlap([{ enum: ["a", "b"] }, { const: "b" }])).toEqual([
      message("schema at position 1", "schema at position 2", 'Both schemas allow the values ["b"].'),
    ])
    expect(overlap([{ type: ["string", "null"] }, { type: "integer", nullable: true }])).toEqual([
      message("schema at position 1", "schema at position 2", "Both schemas accept `null`."),
    ])
    expect(overlap([{ type: "string", title: "S" }, { type: ["string", "integer"] }])).toEqual([
      message("`S`", "schema at position 2", "Both schemas accept `string`."),
    ])
    expect(overlap([{ type: "integer" }, { type: "number" }])).toEqual([
      message("schema at position 1", "schema at position 2", "Both schemas accept `integer`."),
    ])
    expect(overlap([{ type: "number", enum: [1.5] }, { type: "integer" }])).toEqual([])
    expect(overlap([{ type: "number" }, { type: "integer", enum: [1] }])).toEqual([
      message("schema at position 1", "schema at position 2", "Both schemas accept `integer`."),
    ])
  })

  it("discriminator gaps (not in OpenAPI 3.2)", () => {
    const schemas = {
      P: { type: "object", properties: { kind: { type: "string" } } },
      Q: { type: "object", properties: { kind: { type: "string" } }, required: ["kind"] },
      R: { type: "object", properties: { other: {} } },
    }
    const discriminator = { discriminator: { propertyName: "kind" } }
    expect(overlap([ref("P"), ref("Q")], discriminator, schemas)).toEqual([
      message(
        "`#/components/schemas/P`",
        "`#/components/schemas/Q`",
        "Add `kind` to `required` in every schema; the `discriminator` cannot read a property a value may omit.",
      ),
    ])
    expect(overlap([ref("P"), ref("R")], discriminator, schemas)).toEqual([
      message(
        "`#/components/schemas/P`",
        "`#/components/schemas/R`",
        "Declare `kind` in every schema and add it to `required`; the `discriminator` cannot read a property a value may omit.",
      ),
    ])
    expect(overlap([ref("Q"), ref("Q2")], discriminator, { ...schemas, Q2: schemas.Q })).toEqual([])
    expect(overlap([ref("P"), ref("Q")], { discriminator: { propertyName: 1 } }, schemas)).toEqual([])
    const later = {
      ...(oas30({ ...schemas, O: { oneOf: [ref("P"), ref("Q")], ...discriminator } }) as object),
      openapi: "3.2.0",
    }
    expect(run(rule, later)).toEqual([])
  })

  it("shared properties", () => {
    const a = { type: "object", properties: { id: { type: "string" }, kind: { enum: ["a"] } }, required: ["id"] }
    const b = { type: "object", properties: { id: { type: "string" }, kind: { enum: ["b"] } } }
    expect(overlap([a, b])).toEqual([
      message(
        "schema at position 1",
        "schema at position 2",
        "Add `kind` to `required` in every schema; an optional property cannot distinguish the schemas. Other shared properties: `id`.",
      ),
    ])
    expect(
      overlap([
        { ...a, required: ["kind"] },
        { ...b, required: ["kind"] },
      ]),
    ).toEqual([])
    expect(
      overlap(
        [{ properties: { id: { type: "string" } } }, { properties: { id: { type: "string" } } }].map((s, i) => ({
          ...s,
          title: `T${i}`,
        })),
      ),
    ).toEqual([
      message(
        "`T0`",
        "`T1`",
        "Both schemas define `id` without constraints that exclude each other. Add a discriminator, or constrain the shared properties to different values.",
      ),
    ])
    expect(
      overlap([
        { properties: { a: {} }, required: ["a"] },
        { properties: { b: {} }, required: ["b"] },
      ]),
    ).toEqual([])
    expect(
      overlap([
        { properties: { a: {} }, additionalProperties: false },
        { properties: { b: {} }, required: ["b"] },
      ]),
    ).toEqual([])
    expect(
      overlap([{ properties: { a: {} } }, { properties: { b: {} }, additionalProperties: false, required: ["a"] }]),
    ).toEqual([])
    expect(overlap([{ properties: { a: {} } }, { properties: { b: {} } }])).toEqual([])
    expect(overlap([{ properties: { a: { pattern: "x" } } }, { properties: { a: {} } }])).toEqual([])
    expect(overlap([{ properties: { a: ref("Gone") } }, { properties: { a: {} } }])).toEqual([])
    expect(overlap([{ properties: { a: {} }, type: "object" }, { type: "object" }])).toEqual([])
  })

  it("members that cannot be judged or resolved", () => {
    expect(overlap([{ type: "string", minLength: 1 }, { type: "string" }])).toEqual([])
    expect(overlap([ref("Gone"), { type: "string" }])).toEqual([])
    expect(overlap([{ type: "string" }, { type: "string" }])).toEqual([
      `${at("O")}/oneOf/1 Schema in \`oneOf\` duplicates the schema at position 1.`,
    ])
    expect(overlap([{ "x-a": 1 }, { enum: "ab" }])).toEqual([])
  })

  it("names a reference as written", () => {
    const doc = oas30({ S: { type: "string" }, O: { oneOf: [ref("S"), { type: "string" }] } })
    expect(run(rule, doc, REDOCLY, { writtenRef: writtenS })).toEqual([
      message("`./s.yaml`", "schema at position 2", "Both schemas accept `string`."),
    ])
  })
})
