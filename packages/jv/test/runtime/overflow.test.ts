// Depth safety: no schema or value makes a public method throw. Self-referencing composites, recursion deeper than
// the interpreter's limit, schemas nested deeper than preparation can follow and regular expressions V8 cannot
// compile give the compile issue Spectral reports for what Ajv throws.

import { spawnSync } from "node:child_process"
import { describe, expect, it } from "vite-plus/test"
import { DocumentValidator } from "../../src/document/validator.ts"
import { issueOf, MAX_DEPTH, OVERFLOW_MESSAGE, STACK_OVERFLOW } from "../../src/runtime/overflow.ts"
import { SchemaValidator } from "../../src/standalone/validator.ts"

const nest = (depth: number, wrap: (inner: unknown) => unknown, leaf: unknown): unknown => {
  let value = leaf
  for (let i = 0; i < depth; i++) value = wrap(value)
  return value
}

const SELF: Readonly<Record<string, unknown>> = {
  oneOf: { oneOf: [{ $ref: "#" }] },
  anyOf: { anyOf: [{ $ref: "#" }] },
  allOf: { allOf: [{ $ref: "#" }] },
  not: { not: { $ref: "#" } },
  ref: { $ref: "#" },
  // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema's `then`
  if: { if: { $ref: "#" }, then: { type: "string" } },
  cycle: { $defs: { a: { allOf: [{ $ref: "#/$defs/b" }] }, b: { oneOf: [{ $ref: "#/$defs/a" }] } }, $ref: "#/$defs/a" },
}

/** A schema whose `type` throws when it is read. */
const throwingType = (error: Error): object =>
  Object.defineProperty({}, "type", {
    enumerable: true,
    get: () => {
      throw error
    },
  })

describe("depth safety of SchemaValidator", () => {
  it.each(Object.entries(SELF))("reports the overflow of a schema whose %s applies itself", (_, schema) => {
    for (const allErrors of [false, true])
      expect(new SchemaValidator().check(schema, { a: 1 }, { dialect: "draft2020-12", allErrors })).toEqual(
        STACK_OVERFLOW,
      )
    expect(new SchemaValidator().results(1, ["x"], { schema, dialect: "draft2020-12" })).toEqual([
      { message: OVERFLOW_MESSAGE, path: ["x"] },
    ])
  })

  it("stops recursion over deep data at the interpreter's limit, whatever the caller's stack", () => {
    // In a plain Node process with a stack that V8's own limit cannot cut short (a loaded machine keeps frames in the
    // interpreter tier longer, and vitest's caller stack is deep): the interpreter's limit alone decides, the same
    // from a shallow caller and from one 2,000 frames deep.
    const script = `import { SchemaValidator } from ${JSON.stringify(new URL("../../src/index.ts", import.meta.url).href)}
const nest = (depth) => { let v = {}; for (let i = 0; i < depth; i++) v = { a: v }; return v }
const schema = { type: "object", properties: { a: { $ref: "#" } } }
const levels = ${MAX_DEPTH / 2}
const below = (frames, run) => (frames === 0 ? run() : below(frames - 1, run))
const out = []
for (const frames of [0, 2000]) {
  const validator = new SchemaValidator()
  out.push(below(frames, () => [levels - 1, levels, 100000].map((depth) => validator.check(schema, nest(depth)))))
}
console.log(JSON.stringify(out))`
    const child = spawnSync(
      process.execPath,
      ["--stack-size=3000", "--conditions=source", "--input-type=module", "-e", script],
      { encoding: "utf8" },
    )
    expect(child.stderr).toBe("")
    const outcomes = [null, STACK_OVERFLOW, STACK_OVERFLOW]
    expect(JSON.parse(child.stdout)).toEqual([outcomes, outcomes])
    const recursive = { type: "object", properties: { a: { $ref: "#" } } }
    expect(
      new SchemaValidator().check(
        recursive,
        nest(100_000, (a) => ({ a }), {}),
      ),
    ).toEqual(STACK_OVERFLOW)
  })

  it("reports what preparing a schema throws at the stack's limit, and rethrows anything else", () => {
    expect(new SchemaValidator().check(throwingType(new RangeError("deep")), 1)).toEqual({
      missing: false,
      message: "deep",
    })
    expect(() => new SchemaValidator().check(throwingType(new TypeError("bug")), 1)).toThrow("bug")
  })

  it("reports schemas nested 20,000 levels, in plain Node", () => {
    // vitest's module wrappers can turn V8's overflow into a TypeError (prepared.test.ts); plain Node is what runs
    const script = `import { SchemaValidator, DocumentValidator } from ${JSON.stringify(new URL("../../src/index.ts", import.meta.url).href)}
const nest = (wrap) => { let v = { type: "string" }; for (let i = 0; i < 20000; i++) v = wrap(v); return v }
const wraps = [(a) => ({ type: "object", properties: { a } }), (a) => ({ type: "array", items: a }), (a) => ({ allOf: [a] }), (a) => ({ oneOf: [a, { type: "integer" }] })]
const out = []
for (const wrap of wraps) {
  out.push(new SchemaValidator().check(nest(wrap), "s"))
  const doc = new DocumentValidator({ components: { schemas: { A: nest(wrap) } } })
  out.push(doc.check(doc.nodeAt("/components/schemas/A"), "s"))
}
console.log(JSON.stringify(out))`
    const child = spawnSync(process.execPath, ["--conditions=source", "--input-type=module", "-e", script], {
      encoding: "utf8",
    })
    expect(child.stderr).toBe("")
    expect(JSON.parse(child.stdout)).toEqual(Array.from({ length: 8 }, () => STACK_OVERFLOW))
  })

  it("reports a pattern V8 cannot compile with V8's message, as Spectral reports Ajv's", () => {
    const schema = { type: "string", pattern: `^(a|b)*${"c".repeat(100_000)}$` }
    const outcome = new SchemaValidator().check(schema, "a")
    expect(outcome).toMatchObject({ missing: false })
    expect((outcome as { message: string }).message).toMatch(
      /^Invalid regular expression: .*Regular expression too large$/,
    )
  })
})

const doc = (schemas: Record<string, unknown>): unknown => ({ components: { schemas } })

describe("depth safety of DocumentValidator", () => {
  it.each(Object.keys(SELF).filter((name) => name !== "cycle"))("reports a component whose %s names itself", (name) => {
    const own = JSON.parse(JSON.stringify(SELF[name]).replaceAll('"#"', '"#/components/schemas/A"')) as unknown
    for (const cycles of ["cut", "follow"] as const) {
      const validator = new DocumentValidator(doc({ A: own }), { cycles, dialect: "draft2020-12" })
      const node = validator.nodeAt("/components/schemas/A")
      expect(node).toBeDefined()
      if (node === undefined) continue
      const outcome = validator.check(node, { a: 1 })
      expect(cycles === "cut" ? outcome : JSON.stringify(outcome)).toEqual(
        cycles === "cut" ? "skip" : JSON.stringify(STACK_OVERFLOW),
      )
      expect(() => validator.results(node, 1, ["x"])).not.toThrow()
    }
  })

  it("reports a schema that cannot be prepared, at every later check too, and rethrows anything else", () => {
    const validator = new DocumentValidator(doc({ A: throwing(new RangeError(OVERFLOW_MESSAGE)) }))
    const node = validator.nodeAt("/components/schemas/A")
    expect(node).toBeDefined()
    if (node === undefined) return
    expect(validator.check(node, {})).toEqual(STACK_OVERFLOW)
    expect(validator.check(node, { a: 1 }, { allErrors: true })).toEqual(STACK_OVERFLOW)
    expect(validator.results(node, {}, ["p"])).toEqual([{ message: OVERFLOW_MESSAGE, path: ["p"] }])
    expect(validator.nodeAt("/components/schemas/A")).toBe(node)
    const buggy = new DocumentValidator(doc({ A: throwing(new TypeError("bug")) }))
    expect(() => buggy.nodeAt("/components/schemas/A")).toThrow("bug")
  })

  it("reports data nested deeper than the limit against a recursive component", () => {
    const schema = { type: "object", properties: { a: { $ref: "#/components/schemas/A" } } }
    const validator = new DocumentValidator(doc({ A: schema }), { cycles: "follow" })
    const node = validator.nodeAt("/components/schemas/A")
    if (node === undefined) throw new Error("missing node")
    expect(
      validator.check(
        node,
        nest(10, (a) => ({ a }), {}),
      ),
    ).toBeNull()
    expect(
      validator.check(
        node,
        nest(50_000, (a) => ({ a }), {}),
      ),
    ).toEqual(STACK_OVERFLOW)
  })
})

/** Schema `properties` that throw from the second read on (the constructor's walk reads them once, preparing again). */
const throwing = (error: Error, after = 1): object => {
  let reads = 0
  return Object.defineProperty({}, "properties", {
    enumerable: true,
    get: () => {
      if (reads++ >= after) throw error
      return {}
    },
  })
}

describe("depth safety of DocumentValidator checks", () => {
  it("reports what a check throws at the stack's limit, and rethrows anything else", () => {
    const deep = new DocumentValidator(doc({ A: throwing(new RangeError(OVERFLOW_MESSAGE), 4) }))
    const node = deep.nodeAt("/components/schemas/A")
    if (node === undefined) throw new Error("missing node")
    expect(deep.check(node, {})).toEqual(STACK_OVERFLOW)
    const buggy = new DocumentValidator(doc({ A: throwing(new TypeError("bug"), 4) }))
    const other = buggy.nodeAt("/components/schemas/A")
    if (other === undefined) throw new Error("missing node")
    expect(() => buggy.check(other, {})).toThrow("bug")
  })
})

describe("overflow helpers", () => {
  it("turns RangeError and SyntaxError into issues, nothing else", () => {
    expect(issueOf(new RangeError("r"))).toEqual({ missing: false, message: "r" })
    expect(issueOf(new SyntaxError("s"))).toEqual({ missing: false, message: "s" })
    expect(issueOf(new TypeError("t"))).toBeUndefined()
  })
})
