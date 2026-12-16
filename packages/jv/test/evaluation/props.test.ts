// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
// Evaluated properties that Ajv merges at run time (eval-props.ts, eval-run.ts) against Ajv 2019-09 and 2020-12.

import { describe, expect, it } from "vite-plus/test"
import { expectParity } from "../oracle.ts"
import { Compiler } from "../../src/compile/compiler.ts"
import { VOCAB_2020 } from "../../src/core/constants.ts"
import { replayPrograms } from "../../src/evaluation/props.ts"
import { evaluatedKey, evaluatedOf } from "../../src/evaluation/run.ts"
import { Resources } from "../../src/compile/resources.ts"
import { State } from "../../src/runtime/state.ts"

const MODERN = ["draft2019-09", "draft2020-12"] as const
const objects = [{}, { a: 1 }, { a: 1, b: 2 }, { b: "x", c: 1 }, { "x-a": 1, z: 2 }, { a: { a: 1, z: 1 } }, "s"]

/** A fresh object per use (one raw schema with calls at two code locations gets a program per location). */
const call = (): object => ({ $ref: "#/$defs/c" })

const programsOf = (schema: object) => {
  const compiler = new Compiler(new Resources(schema, { idKey: "$id", cuts: false }), {
    vocab: VOCAB_2020,
    applyRefSiblings: true,
  })
  return { compiler, programs: replayPrograms(compiler, compiler.node(schema), VOCAB_2020) }
}

describe("run-time evaluated properties", () => {
  it("merges passing branches of anyOf, oneOf, if/then/else and dependent schemas", () => {
    expectParity(
      { anyOf: [{ properties: { a: {} } }, { properties: { b: {} } }], unevaluatedProperties: false },
      objects,
      MODERN,
    )
    expectParity(
      { properties: { z: {} }, oneOf: [{ properties: { a: {} } }, { required: ["b"] }], unevaluatedProperties: false },
      objects,
      MODERN,
    )
    expectParity(
      {
        if: { properties: { a: { const: 1 } } },
        then: { properties: { b: {} } },
        else: { properties: { c: {} } },
        unevaluatedProperties: false,
      },
      objects,
      MODERN,
    )
    expectParity(
      {
        dependentSchemas: { a: { properties: { b: {} } }, c: { additionalProperties: true } },
        unevaluatedProperties: false,
      },
      objects,
      MODERN,
    )
    expectParity(
      { allOf: [{ anyOf: [{ properties: { a: {} } }] }], properties: { b: {} }, unevaluatedProperties: false },
      objects,
      MODERN,
    )
  })

  it("reads the evaluated properties of called functions, also while they are compiled", () => {
    const defs = { $defs: { r: { $ref: "#/$defs/p", properties: { b: {} } }, p: { properties: { a: {} } } } }
    expectParity({ ...defs, $ref: "#/$defs/r", unevaluatedProperties: false }, objects, MODERN)
    expectParity(
      { properties: { a: { $ref: "#" } }, anyOf: [{ $ref: "#" }, { required: ["z"] }], unevaluatedProperties: false },
      objects,
      MODERN,
    )
    expectParity(
      {
        $defs: { t: { $ref: "#/$defs/u" }, u: { additionalProperties: true } },
        anyOf: [{ $ref: "#/$defs/t" }],
        unevaluatedProperties: false,
      },
      objects,
      MODERN,
    )
  })

  it("follows dynamic references to the registered anchor or the current function", () => {
    const anchored = {
      $dynamicAnchor: "meta",
      properties: { a: { $dynamicRef: "#meta" } },
      anyOf: [{ $dynamicRef: "#meta" }, { properties: { z: {} } }],
      unevaluatedProperties: false,
    }
    expectParity(anchored, objects, ["draft2020-12"])
    const plain = {
      $defs: { o: { additionalProperties: true }, e: {} },
      oneOf: [{ properties: { b: {} } }, { type: "string" }],
      properties: { a: { $dynamicRef: "#missing" } },
      allOf: [{ $ref: "#/$defs/o" }],
      unevaluatedProperties: false,
    }
    expectParity(plain, objects, ["draft2020-12"])
    expectParity(
      { $recursiveAnchor: true, anyOf: [{ $recursiveRef: "#" }, true], unevaluatedProperties: false },
      objects,
      ["draft2019-09"],
    )
  })

  it("marks pattern keys into a variable an earlier keyword declared, which Ajv may leave undefined", () => {
    const failing = {
      if: { $ref: "#/$defs/d" },
      else: { required: ["a"] },
      patternProperties: { "^x-": {} },
      $defs: { d: { anyOf: [{ properties: { a: { $ref: "#" } } }], required: ["q"] } },
    }
    expectParity(failing, objects, MODERN)
    expectParity(
      {
        anyOf: [{ additionalProperties: true }],
        properties: { a: {} },
        patternProperties: { "^x-": { type: "number" } },
      },
      objects,
      MODERN,
    )
    expectParity({ ...failing, $dynamicRef: "#n", $recursiveRef: "#" }, objects, ["draft2020-12"])
  })

  it("compiles every subschema in Ajv's order (calls inside any keyword)", () => {
    const sink = {
      $defs: { c: { properties: { a: { $ref: "#" } } }, s: { properties: { s: {} } } },
      $ref: "#/$defs/s",
      not: call(),
      propertyNames: { maxLength: 3 },
      dependencies: { a: call(), b: ["a"] },
      items: call(),
      contains: call(),
      prefixItems: [call()],
      additionalProperties: { type: "number" },
      anyOf: [call(), { properties: { b: {} } }],
      oneOf: [true, call()],
      allOf: [true, call(), { additionalProperties: true }],
      if: call(),
      then: call(),
      else: { patternProperties: { "^z": call() } },
      patternProperties: { "^x": call() },
      unevaluatedProperties: false,
    }
    expectParity(sink, [...objects, [1, { a: 1 }], [{}]], MODERN)
    expectParity({ ...sink, unevaluatedItems: call() }, [[1, { a: 1 }]], ["draft2020-12"])
    expectParity(
      { unevaluatedItems: { $ref: "#" }, items: true, anyOf: [{}], unevaluatedProperties: false },
      [[1], {}],
      MODERN,
    )
    const tuple2019 = {
      items: [call()],
      additionalItems: call(),
      contains: call(),
      minContains: 0,
      anyOf: [call()],
      unevaluatedProperties: false,
    }
    expectParity(tuple2019, [[1, 2], { a: 1 }], ["draft2019-09"])
    expectParity({ ...tuple2019, additionalItems: false }, [[1, 2]], ["draft2019-09"])
    const merged = {
      $defs: { d: { $dynamicAnchor: "m", properties: { a: {} } } },
      properties: { p: {} },
      anyOf: [{ $ref: "#/$defs/d" }],
      patternProperties: { "^q": {} },
      allOf: [{ $dynamicRef: "#m" }],
      dependentSchemas: { a: true, b: { properties: { c: {} } } },
      unevaluatedProperties: false,
    }
    expectParity(merged, objects, ["draft2020-12"])
    expectParity({ dependencies: { a: ["b"] }, anyOf: [{}], unevaluatedProperties: false }, objects, MODERN)
    expectParity({ prefixItems: 1, anyOf: [{}], unevaluatedProperties: false }, objects, ["draft2020-12"])
  })

  it("replays a dynamic anchor below a function root and one schema with calls at two code locations", () => {
    const anchored = {
      anyOf: [{ properties: { a: { $dynamicAnchor: "x", properties: { b: {} } } } }],
      unevaluatedProperties: false,
    }
    expectParity(anchored, objects, ["draft2020-12"])
    expectParity(
      {
        allOf: [{ $dynamicRef: "#x" }],
        $defs: { d: { $dynamicAnchor: "x", anyOf: [{ properties: { q: {} } }] } },
        unevaluatedProperties: false,
      },
      [...objects, { q: 1 }],
      ["draft2020-12"],
    )
    const shared = { $ref: "#/$defs/c" }
    const twice = {
      properties: { a: shared, b: shared },
      anyOf: [shared, { properties: { z: {} } }],
      $defs: { c: { oneOf: [{ properties: { a: {} } }, { $ref: "#" }] } },
      unevaluatedProperties: false,
    }
    expectParity(twice, [...objects, { a: { a: 1 }, b: {}, z: 1 }], MODERN)
    const { programs } = programsOf({ properties: { a: shared, b: shared }, $defs: { c: { anyOf: [{}] } } })
    expect(programs.values().length).toBeGreaterThan(3)
  })

  it("replays evaluated items merged at run time, with Ajv's results for true and undefined counts", () => {
    const items = [[], [1], [1, 2], [1, "a", 3], ["a", "b", "c", "d"]]
    expectParity({ anyOf: [{ prefixItems: [{}] }, { items: true }], unevaluatedItems: false }, items, ["draft2020-12"])
    expectParity({ anyOf: [{ prefixItems: [{}] }, { items: true }], unevaluatedItems: { type: "string" } }, items, [
      "draft2020-12",
    ])
    expectParity({ oneOf: [{ items: [{}, {}] }, { contains: { type: "string" } }], unevaluatedItems: false }, items, [
      "draft2019-09",
    ])
    expectParity(
      { if: { prefixItems: [{ const: 1 }] }, then: { prefixItems: [{}, {}] }, unevaluatedItems: false },
      items,
      ["draft2020-12"],
    )
    expectParity(
      { $ref: "#/$defs/d", $defs: { d: { anyOf: [{ prefixItems: [{}] }] } }, unevaluatedItems: false },
      items,
      ["draft2020-12"],
    )
    expectParity({ dependentSchemas: { length: { prefixItems: [{}] } }, anyOf: [{}], unevaluatedItems: false }, items, [
      "draft2020-12",
    ])
  })

  it("gives a callee's evaluated properties and reads them as unevaluatedProperties does", () => {
    const { compiler } = programsOf({})
    const st = new State(compiler)
    expect(evaluatedOf(null, st)).toBeUndefined()
    const { programs } = programsOf({ properties: { a: {} } })
    const prog = programs.values()[0] ?? null
    expect(evaluatedOf(prog, st)).toEqual({ a: true })
    expect(evaluatedOf(prog, st)).toBe(evaluatedOf(prog, st))
    expect(evaluatedKey(undefined, st, "a")).toBe(false)
    expect(evaluatedKey(true, st, "a")).toBe(true)
    expect(evaluatedKey(new Set(["a"]), st, "a")).toBe(true)
  })
})

/**
 * Subschemas whose keyword value has the wrong type (`allOf: false`) or is a boolean schema, below keywords Ajv merges
 * evaluated properties or items through, next to `unevaluatedProperties`/`unevaluatedItems`: Ajv's compile error
 * (here the meta-schema's), never an internal error of the replay.
 */
const WRONG_TYPE_SHAPES: readonly object[] = (() => {
  const shapes: object[] = []
  const inner = ["allOf", "anyOf", "oneOf", "not", "if", "then", "else", "items", "prefixItems", "properties", "$ref"]
  for (const unevaluated of ["unevaluatedProperties", "unevaluatedItems"])
    for (const value of [false, true, 1]) {
      for (const outer of ["oneOf", "anyOf", "allOf"])
        for (const keyword of inner) shapes.push({ [outer]: [{ [keyword]: value }], [unevaluated]: false })
      for (const keyword of ["allOf", "anyOf", "oneOf", "dependentSchemas", "patternProperties"]) {
        shapes.push({ not: { [keyword]: value }, [unevaluated]: false })
        shapes.push({ if: { [keyword]: value }, then: {}, [unevaluated]: false })
        shapes.push({ if: true, then: { [keyword]: value }, else: { [keyword]: value }, [unevaluated]: false })
        shapes.push({ dependentSchemas: { a: { [keyword]: value } }, [unevaluated]: false })
        shapes.push({ anyOf: [{}], [keyword]: value, [unevaluated]: false })
      }
    }
  return shapes
})()

describe("keyword values of the wrong type below replayed keywords", () => {
  it("gives Ajv's compile error for { oneOf: [{ allOf: false }], unevaluatedProperties: false }", () => {
    expectParity({ oneOf: [{ allOf: false }], unevaluatedProperties: false }, [{ a: 1 }, [1], 1], MODERN)
  })

  it("gives Ajv's outcome in every sibling shape", () => {
    for (const schema of WRONG_TYPE_SHAPES) expectParity(schema, [{ a: 1 }, [1]], MODERN)
  })

  it("prepares no replay past a keyword of the wrong type", () => {
    const { programs } = programsOf({ oneOf: [{ allOf: false, anyOf: [{}] }], unevaluatedProperties: false })
    expect(programs.values().length).toBeGreaterThan(0)
  })
})
