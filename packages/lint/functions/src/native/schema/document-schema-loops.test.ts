import { getProp, itemAt, type JsonPath } from "@aspec/lint-core"
import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { run, REDOCLY } from "../../../test/native-c4c-support.ts"
import { documentSchema } from "./document-schema.ts"
import { refLoops } from "./document-schema-loops.ts"
import { isRefLoop } from "./document-schema-refs.ts"

/** The previous implementation (a path copy per node): the oracle of the allocation-free walk. */
const oracle = (root: unknown): { path: JsonPath; ref: string }[] => {
  const found: { path: JsonPath; ref: string }[] = []
  const seen = new Set<object>()
  const stack: [unknown, JsonPath][] = [[root, []]]
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [value, path] = top
    if (typeof value !== "object" || value === null || seen.has(value)) continue
    seen.add(value)
    const ref = Array.isArray(value) ? undefined : getProp(value, "$ref")
    if (typeof ref === "string" && isRefLoop(root, value)) found.push({ path: [...path, "$ref"], ref })
    const keys: readonly (string | number)[] = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = itemAt(keys, i)
      stack.push([Reflect.get(value, key), [...path, key]])
    }
  }
  return found
}

const REFS = ["#/a", "#/a/0", "#/b", "#/b/c", "#/b/c/d", "#/s", "#/a/1/x", "#/missing"]

const LOOP = {
  openapi: "3.0.3",
  info: { title: "T", version: "1" },
  paths: {},
  components: {
    schemas: {
      A: { $ref: "#/components/schemas/B" },
      B: { $ref: "#/components/schemas/A" },
      C: { type: "object", properties: { child: { $ref: "#/components/schemas/C" } } },
      D: { $ref: "#/components/schemas/A" },
      E: { $ref: "other.yaml#/X" },
      F: { $ref: "#/components/schemas/missing" },
      G: { $ref: "#/components/schemas/G" },
    },
  },
}

describe("document-schema, reference loops", () => {
  it("tells a loop that reaches no value from recursion, missing targets and other files", () => {
    const schemas = LOOP.components.schemas
    expect(isRefLoop(LOOP, schemas.A)).toBe(true)
    expect(isRefLoop(LOOP, schemas.D)).toBe(true)
    expect(isRefLoop(LOOP, schemas.G)).toBe(true)
    expect(isRefLoop(LOOP, schemas.C.properties.child)).toBe(false)
    expect(isRefLoop(LOOP, schemas.E)).toBe(false)
    expect(isRefLoop(LOOP, schemas.F)).toBe(false)
  })

  it("finds each looping reference once, in document order, also in lists", () => {
    const shared = { $ref: "#/x/0" }
    expect(refLoops({ x: [shared, shared], y: shared })).toEqual([{ path: ["x", 0, "$ref"], ref: "#/x/0" }])
    expect(refLoops(LOOP).map(({ path }) => path.join("/"))).toEqual([
      "components/schemas/A/$ref",
      "components/schemas/B/$ref",
      "components/schemas/D/$ref",
      "components/schemas/G/$ref",
    ])
  })

  it("reports them at the reference under the native profile with either validator, not under Redocly's", () => {
    const expected = [
      '/components/schemas/A/$ref Reference "#/components/schemas/B" loops without reaching a value',
      '/components/schemas/B/$ref Reference "#/components/schemas/A" loops without reaching a value',
      '/components/schemas/D/$ref Reference "#/components/schemas/A" loops without reaching a value',
      '/components/schemas/G/$ref Reference "#/components/schemas/G" loops without reaching a value',
    ]
    expect(run(documentSchema, LOOP)).toEqual(expected)
    expect(run(documentSchema, LOOP, { options: { validator: "type-tree" } })).toEqual(expected)
    expect(run(documentSchema, LOOP, REDOCLY).filter((line) => line.includes("loops"))).toEqual([])
  })

  it("finds what a walk copying the path at every node finds, in the same order, on shared and nested values", () => {
    const leaf = fc.oneof(
      fc.constantFrom(...REFS).map((ref) => ({ $ref: ref })),
      fc.constantFrom(null, 1, "s", true),
    )
    const tree = fc.letrec<{ node: unknown }>((tie) => ({
      node: fc.oneof(
        { depthSize: "small", withCrossShrink: true },
        leaf,
        fc.array(tie("node"), { maxLength: 4 }),
        fc.dictionary(fc.constantFrom("a", "b", "c", "d", "x", "$ref"), tie("node"), { maxKeys: 4 }),
      ),
    })).node
    fc.assert(
      fc.property(tree, tree, fc.constantFrom(...REFS), (a, b, ref) => {
        const shared = { $ref: ref }
        const root = { a: [a, shared, { x: shared }], b: { c: b, d: [shared, [shared]] }, s: { $ref: "#/s" } }
        expect(refLoops(root)).toEqual(oracle(root))
      }),
    )
    expect(refLoops("primitive")).toEqual([])
    const deep = { a: [{ b: [{ $ref: "#/x" }] }, { c: { $ref: "#/y" } }], x: { $ref: "#/a/0/b/0" }, y: { $ref: "#/y" } }
    expect(refLoops(deep)).toEqual(oracle(deep))
    expect(refLoops(deep).map(({ path }) => path.join("/"))).toEqual(["a/0/b/0/$ref", "a/1/c/$ref", "x/$ref", "y/$ref"])
  })
})
