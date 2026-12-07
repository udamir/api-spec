// The followed walk and its reference decisions run without recursion: chains of references far deeper than any stack
// are resolved, located and replayed to the end, the same way every time.

import { defineRule } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { CHAIN_SHAPES, chainDocument } from "../../support/deep-chains.ts"
import { Sink } from "../../../src/engine/sink.ts"
import { Counts } from "../../../src/engine/tree/counts.ts"
import { pointerLocation, referenceLoops } from "../../../src/engine/tree/followed.ts"
import { treeRule } from "../../../src/engine/tree/rules.ts"
import { runTree } from "../../../src/engine/tree/run.ts"
import { StemGraph } from "../../../src/engine/tree/stem.ts"

/** Visits of a `follow: "resolved"` rule below `/paths` (or everywhere) of the document. */
const visitsOf = (root: unknown, everywhere = false): number => {
  let visits = 0
  const visit = (): void => {
    visits++
  }
  const rule = treeRule(
    defineRule({
      id: "probe",
      severity: "hint",
      follow: "resolved",
      paths: { unknown: everywhere ? { "/**": { visit } } : { "/paths": { "/**": { visit } } } },
    }),
  )
  runTree({ rules: [rule], tree: undefined, root, sink: new Sink(), sinkTree: "model-raw", follow: {} })
  return visits
}

describe("the followed walk on documents deeper than the stack", () => {
  for (const shape of CHAIN_SHAPES)
    it(`follows a ${shape} of 20,000 references`, () => {
      const visits = visitsOf(chainDocument(shape, 20_000))
      expect(visits).toBe(visitsOf(chainDocument(shape, 20_000)))
      expect(visits).toBeGreaterThan(shape === "nesting" || shape === "allOf" ? 40_000 : 10)
    })

  for (const shape of ["chain", "composed"] as const)
    it(`decides a ${shape} of 20,000 references over the whole document in linear time`, () => {
      // every schema's `$ref` is decided once, from its written place: each link and its chain's outcome once
      expect(visitsOf(chainDocument(shape, 20_000), true)).toBe(60_019)
    })

  it("replays the targets of a chain visited again", () => {
    // the components are walked after the paths: every schema's subtree was recorded below the first one
    expect(visitsOf(chainDocument("nesting", 300), true)).toBe(visitsOf(chainDocument("nesting", 300), true))
    expect(visitsOf(chainDocument("chain", 2_000), true)).toBe(6_019)
  })

  it("locates pointers through chains of 20,000 references", () => {
    const root = chainDocument("chain", 20_000)
    expect(pointerLocation(root, ["components", "schemas", "A0", "type"])).toEqual([
      "components",
      "schemas",
      "A19999",
      "type",
    ])
    // kept targets are shared, the answers are copies
    pointerLocation(root, ["components", "schemas", "A1"])?.push("x")
    expect(pointerLocation(root, ["components", "schemas", "A1"])).toEqual(["components", "schemas", "A19999"])
    expect(referenceLoops(root, { $ref: "#/components/schemas/A0" })).toBe(false)
  })

  it("answers a loop the same wherever it is asked from", () => {
    const loop = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: { $ref: "#/a" }, d: { $ref: "#/a/x" } }
    expect([referenceLoops(loop, loop.b), referenceLoops(loop, loop.a), pointerLocation(loop, ["d"])]).toEqual([
      true,
      true,
      undefined,
    ])
    expect(referenceLoops({ a: 1 }, { $ref: "x.yaml" })).toBe(false)
    expect(pointerLocation(1, ["a"])).toBeUndefined()
  })

  it("counts objects open at several levels", () => {
    const counts = new Counts()
    const value = {}
    counts.add(value)
    counts.add(value)
    counts.delete(value)
    expect(counts.has(value)).toBe(true)
    counts.delete(value)
    expect(counts.has(value)).toBe(false)
    counts.delete(value)
    expect(counts.has(value)).toBe(false)
  })

  it("lists what a target reaches only for a prefix some site points at", () => {
    const stem = new StemGraph()
    stem.addSite(["m", "n", "o"], ["z"])
    stem.addSite(["z", "t", "v", "w"], ["m"])
    stem.addSite(["z", "t", "u"], ["m", "n"])
    stem.addSite(["z", "y", "w", "x"], ["q"])
    // `z` is a target, reached from `z/t` through `m` and `m/n`
    expect(stem.isCircular(["z", "y", "w"], ["z", "t"])).toBe(true)
    expect(stem.isCircular(["q", "r"], ["m"])).toBe(false)
  })
})
