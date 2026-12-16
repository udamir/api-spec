// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
// Cases the Ajv fallback used to validate, now interpreted natively, against Ajv configured as Spectral configures it.

import { describe, expect, it } from "vite-plus/test"
import { expectParity } from "./oracle.ts"
import { DocumentValidator } from "../src/document/validator.ts"
import { OP_ITEMS, OP_MERGE_SLOT, OP_MERGE_STATIC, Op, SlotRef } from "../src/evaluation/ops.ts"
import { runOps } from "../src/evaluation/run.ts"
import { SchemaValidator } from "../src/standalone/validator.ts"
import { State } from "../src/runtime/state.ts"

const MODERN = ["draft2019-09", "draft2020-12"] as const
const arrays = [[], [1], [1, "a"], ["a", "b", 3]]
const objects = [{}, { a: 1 }, { a: "x", b: 2 }, { b: [1, "x"], c: 1 }]

describe("errorMessage compile errors and templates where the schema is compiled", () => {
  it("follows inlined and called references", () => {
    const schema = {
      properties: { a: { $ref: "#/definitions/d" }, b: { $ref: "#/definitions/e" }, c: { $ref: "#" } },
      definitions: {
        d: { type: "string", errorMessage: "${1}" },
        e: { $ref: "#/definitions/d", errorMessage: "${0}" },
      },
      errorMessage: { properties: { a: "${0/a}" } },
    }
    expectParity(schema, objects)
    expectParity({ ...schema, definitions: { ...schema.definitions, d: { errorMessage: "${0#}" } } }, objects)
  })

  it("reports the meta-schema errors of lists and string-or-map members", () => {
    for (const errorMessage of [{ items: "x" }, { items: [1, "a"] }, { required: 5 }, { required: { a: 1 } }])
      expectParity({ type: "string", errorMessage }, ["s", 1])
  })

  it("leaves errors of unnamed properties and errors below run-time keys alone", () => {
    expectParity({ required: ["a", "b"], errorMessage: { required: { a: "need a" } } }, objects)
    expectParity({ items: { properties: { a: { type: "string" } }, errorMessage: "m" } }, [[{ a: 1 }], [{ a: "x" }]])
  })

  it("interprets errorMessage of document schemas without properties or items messages", () => {
    const validator = new DocumentValidator({ s: { type: "string", errorMessage: "text ${0}" } })
    const node = validator.nodeAt("/s")
    if (node === undefined) throw new Error("no node")
    const outcome = validator.check(node, 1, { allErrors: true })
    expect(Array.isArray(outcome) ? outcome.map((e) => e.message) : outcome).toEqual(["text 1"])
  })
})

describe("evaluated properties and items merged at run time", () => {
  it("merges a variable after static properties and items", () => {
    expectParity(
      {
        allOf: [{ properties: { a: {} } }, { anyOf: [{ properties: { b: {} } }, true] }],
        unevaluatedProperties: false,
      },
      objects,
      MODERN,
    )
    expectParity(
      { allOf: [{ prefixItems: [{}] }, { anyOf: [{ prefixItems: [{}, {}] }, true] }], unevaluatedItems: false },
      arrays,
      ["draft2020-12"],
    )
  })

  it("merges a branch that evaluates everything into static properties and items", () => {
    expectParity(
      { allOf: [{ properties: { a: {} } }, { additionalProperties: {} }], anyOf: [{}], unevaluatedProperties: false },
      objects,
      MODERN,
    )
    expectParity({ allOf: [{ prefixItems: [{}] }, { items: {} }], anyOf: [{}], unevaluatedItems: false }, arrays, [
      "draft2020-12",
    ])
  })

  it("runs nothing after an applied reference to a called function that fails", () => {
    const schema = {
      $ref: "#/$defs/d",
      anyOf: [{ properties: { a: {} } }],
      unevaluatedProperties: false,
      $defs: { d: { $ref: "#/$defs/e", required: ["b"] }, e: { properties: { b: {} } } },
    }
    expectParity(schema, objects, MODERN)
  })

  it("replays document schemas with references in place", () => {
    const doc = {
      components: {
        schemas: {
          U: {
            anyOf: [{ $ref: "#/components/schemas/A" }, { prefixItems: [{}] }],
            unevaluatedProperties: false,
            unevaluatedItems: false,
          },
          A: { properties: { a: {} } },
        },
      },
    }
    const validator = new DocumentValidator(doc, { dialect: "draft2020-12" })
    const node = validator.nodeAt("/components/schemas/U")
    if (node === undefined) throw new Error("no node")
    const resolved = {
      anyOf: [{ properties: { a: {} } }, { prefixItems: [{}] }],
      unevaluatedProperties: false,
      unevaluatedItems: false,
    }
    const standalone = new SchemaValidator()
    for (const value of [...objects, ...arrays])
      for (const allErrors of [false, true])
        expect(validator.check(node, value, { allErrors })).toEqual(
          standalone.check(resolved, value, { dialect: "draft2020-12", allErrors }),
        )
  })

  it("compiles nothing for a reference to an always valid schema in a resolved tree", () => {
    const doc = { s: { anyOf: [{ $ref: "#/t" }, { properties: { a: {} } }], unevaluatedProperties: false }, t: {} }
    const validator = new DocumentValidator(doc, { dialect: "draft2020-12" })
    const node = validator.nodeAt("/s")
    if (node === undefined) throw new Error("no node")
    const resolved = { anyOf: [{}, { properties: { a: {} } }], unevaluatedProperties: false }
    for (const value of objects)
      expect(validator.check(node, value)).toEqual(
        new SchemaValidator().check(resolved, value, { dialect: "draft2020-12" }),
      )
  })

  it("uses the static evaluation of allOf branches without array keywords", () => {
    expectParity({ allOf: [{ type: "array" }, { prefixItems: [{}] }], unevaluatedItems: false }, arrays, [
      "draft2020-12",
    ])
  })

  it("keeps an items variable that is true, or when the merged variable is undefined", () => {
    const st = new State({
      target: () => {
        throw new Error("no references")
      },
    })
    const to = new SlotRef(0, "")
    runOps([new Op(OP_ITEMS + OP_MERGE_SLOT, to, new SlotRef(1, ""), null)], st)
    expect(st.slots.get("#0")).toBeUndefined()
    st.slots.set("#0", true)
    runOps([new Op(OP_ITEMS + OP_MERGE_STATIC, to, null, ["2"])], st)
    expect(st.slots.get("#0")).toBe(true)
  })
})

/** Data `depth` levels deep whose innermost `a` throws `error` when read. */
const deep = (depth: number, error: Error): object => {
  const bottom = {}
  Object.defineProperty(bottom, "a", {
    enumerable: true,
    get: () => {
      throw error
    },
  })
  let value: object = bottom
  for (let i = 0; i < depth; i++) value = { a: value }
  return value
}

describe("Ajv's own TypeError", () => {
  it("throws where patternProperties marks keys in a variable a skipped branch declares", () => {
    const schema = { if: { required: ["x"] }, then: { properties: { a: {} } }, patternProperties: { "^b": {} } }
    expectParity(schema, [{ b: 1 }, { x: 1, b: 1 }], MODERN)
  })
})

describe("stack exhaustion", () => {
  it("reports a TypeError deep in the recursion as the stack overflow, and other TypeErrors as they are", () => {
    const schema = { properties: { a: { $ref: "#" } } }
    const validator = new SchemaValidator()
    expect(validator.check(schema, deep(150, new TypeError("undefined is not a function")))).toEqual({
      missing: false,
      message: "Maximum call stack size exceeded",
    })
    expect(() => validator.check(schema, deep(3, new TypeError("shallow")))).toThrow("shallow")
    expect(() => validator.check(schema, deep(150, new Error("not a TypeError")))).toThrow("not a TypeError")
  })
})
