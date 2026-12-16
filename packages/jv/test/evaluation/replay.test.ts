// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
import { describe, expect, it } from "vite-plus/test"
import { Compiler } from "../../src/compile/compiler.ts"
import { VOCAB_2019, VOCAB_2020, VOCAB_7 } from "../../src/core/constants.ts"
import { needsReplay, replayFor } from "../../src/evaluation/replay.ts"
import { Resources } from "../../src/compile/resources.ts"

const compilerOf = (schema: object): Compiler =>
  new Compiler(new Resources(schema, { idKey: "$id", cuts: false }), { vocab: VOCAB_2020, applyRefSiblings: true })

const replays = (schema: object): boolean => {
  const compiler = compilerOf(schema)
  return needsReplay(compiler, compiler.node(schema))
}

describe("needsReplay", () => {
  it("interprets statically evaluated unevaluated keywords without the replay", () => {
    expect(replays({ properties: { a: {} }, unevaluatedProperties: false })).toBe(false)
    expect(replays({ allOf: [{ properties: { a: {} } }, true, false], unevaluatedProperties: false })).toBe(false)
    expect(replays({ if: { type: "string" }, unevaluatedProperties: false })).toBe(false)
    expect(replays({ dependencies: { a: ["b"] }, unevaluatedProperties: false })).toBe(false)
    expect(replays({ $ref: "#/$defs/a", $defs: { a: { properties: { a: {} } } }, unevaluatedItems: false })).toBe(false)
    expect(replays({ dependentSchemas: {}, unevaluatedProperties: false })).toBe(false)
    const calledPlain = {
      $ref: "#/$defs/a",
      $defs: { a: { $ref: "#/$defs/b", type: "object" }, b: { required: [] } },
      unevaluatedProperties: false,
    }
    expect(replays(calledPlain)).toBe(false)
  })

  it("replays evaluation merged at run time, anywhere below the root", () => {
    expect(replays({ anyOf: [{}], unevaluatedProperties: false })).toBe(true)
    expect(replays({ oneOf: [{}], unevaluatedItems: false })).toBe(true)
    expect(replays({ if: {}, then: {}, unevaluatedProperties: false })).toBe(true)
    expect(replays({ if: {}, else: {}, unevaluatedItems: false })).toBe(true)
    expect(replays({ $dynamicRef: "#a", unevaluatedProperties: false })).toBe(true)
    expect(replays({ dependentSchemas: { a: {} }, unevaluatedProperties: false })).toBe(true)
    const called = {
      $ref: "#/$defs/a",
      $defs: { a: { $ref: "#/$defs/b", patternProperties: { x: {} } }, b: {} },
      unevaluatedProperties: false,
    }
    expect(replays(called)).toBe(true)
    expect(replays({ properties: { a: { not: { anyOf: [{}], unevaluatedItems: false } } } })).toBe(true)
    expect(replays({ $ref: "#", properties: { a: { $ref: "#" } } })).toBe(false)
  })
})

describe("replayFor", () => {
  it("gives programs only for 2019-09 and later, when something reads them", () => {
    const schema = { anyOf: [{}], unevaluatedProperties: false }
    const compiler = compilerOf(schema)
    expect(replayFor(compiler, compiler.node(schema), VOCAB_2019)).not.toBeNull()
    expect(replayFor(compiler, compiler.node(schema), VOCAB_7)).toBeNull()
    const plain = { type: "object" }
    const other = compilerOf(plain)
    expect(replayFor(other, other.node(plain), VOCAB_2020)).toBeNull()
    const patterns = { patternProperties: { "^a": {} } }
    const third = compilerOf(patterns)
    expect(replayFor(third, third.node(patterns), VOCAB_2020)).toBeNull()
  })
})
