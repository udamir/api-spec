import { describe, it } from "vite-plus/test"
import { expectParity } from "../oracle.ts"

const arrays = [
  [],
  [1],
  ["a"],
  [1, "a"],
  ["a", "b", "c"],
  [1, 1],
  ["1", 1],
  [{ a: 1 }, { a: 1 }],
  [true, null, true],
  "x",
]

describe("array keywords", () => {
  it("checks counts, items and tuples", () => {
    expectParity({ minItems: 1, maxItems: 2 }, arrays)
    expectParity({ items: { type: "string" } }, arrays)
    expectParity({ items: {} }, arrays)
    expectParity({ items: [{ type: "string" }, { type: "number" }] }, arrays, ["draft4", "draft7", "draft2019-09"])
    expectParity({ items: [{ type: "string" }], additionalItems: false }, arrays, ["draft4", "draft7", "draft2019-09"])
    expectParity({ items: [{}], additionalItems: { type: "number" } }, arrays, ["draft4", "draft7", "draft2019-09"])
    expectParity({ items: [{ type: "string" }], additionalItems: {} }, arrays, ["draft4", "draft7", "draft2019-09"])
    expectParity({ additionalItems: false }, arrays, ["draft7"])
    expectParity({ prefixItems: [{ type: "string" }], items: false }, arrays, ["draft2020-12"])
    expectParity({ prefixItems: [{ type: "string" }, {}], items: { type: "number" } }, arrays, ["draft2020-12"])
  })

  it("skips the keywords after a tuple for shorter arrays, as Ajv's code does", () => {
    expectParity(
      { items: [{ type: "string" }], contains: {}, uniqueItems: true },
      [[], ["a"], [1, 1]],
      ["draft4", "draft7"],
    )
    expectParity(
      { items: [{}, { type: "string" }], contains: { type: "number" } },
      [[], [1], [1, "a"], ["a", "b"]],
      ["draft7"],
    )
    expectParity(
      { prefixItems: [{ type: "string" }], items: { type: "number" }, minContains: 0, contains: {} },
      [[], ["a", 1]],
      ["draft2020-12"],
    )
  })

  it("counts contains matches", () => {
    expectParity({ contains: { type: "number" } }, arrays)
    expectParity({ contains: {} }, arrays)
    expectParity({ contains: { type: "number" }, minContains: 2 }, arrays)
    expectParity({ contains: { type: "number" }, maxContains: 1 }, arrays)
    expectParity({ contains: { type: "number" }, minContains: 0 }, arrays)
    expectParity({ contains: { type: "number" }, minContains: 0, maxContains: 1 }, arrays)
    expectParity({ contains: { type: "number" }, minContains: 3, maxContains: 1 }, arrays)
    expectParity({ contains: {}, minContains: 2, maxContains: 3 }, arrays)
    expectParity({ anyOf: [{ contains: { type: "string" } }, { maxItems: 0 }] }, arrays)
  })

  it("finds duplicates as Ajv does", () => {
    expectParity({ uniqueItems: true }, arrays)
    expectParity({ uniqueItems: false }, arrays)
    expectParity({ uniqueItems: true, items: { type: "number" } }, [
      [1, 1],
      [1, "1"],
      [1, 2],
    ])
    expectParity({ uniqueItems: true, items: { type: ["string", "number"] } }, [
      ["1", 1],
      ["a", "a"],
      [1, 2, 1],
    ])
    expectParity({ uniqueItems: true, items: { type: "string", nullable: true } }, [
      ["a", null, null],
      ["a", "a"],
    ])
    expectParity({ uniqueItems: true, items: { type: ["number", "boolean", "null"] } }, [
      [Number.NaN, 1, Number.NaN],
      [0, -0],
      [true, 1, true],
      [null, "null", null],
      ["x", "x", 1],
    ])
    expectParity({ uniqueItems: true, items: { type: "string" } }, [
      ["__proto__", "__proto__"],
      ["toString", "a", "toString"],
      ["a", 1, "b", "a", 1],
    ])
    expectParity({ uniqueItems: true, items: { type: ["string", "integer"] } }, [
      ["__proto__", "__proto__"],
      [1.5, 2, 1.5, 2],
    ])
    const long = Array.from({ length: 20 }, (_, i) => `v${i}`)
    expectParity({ uniqueItems: true, items: { type: "string" } }, [
      long,
      [...long, "v3"],
      ["__proto__", ...long, "__proto__"],
    ])
    expectParity({ uniqueItems: true, items: { type: ["string", "number"] } }, [
      [...long, 1, "1"],
      [...long, 1, "1", 1],
      [...long, "v1"],
      [...long, true, null, "v2"],
    ])
    expectParity({ uniqueItems: true, items: { type: "object" } }, [[{}, {}]])
    expectParity({ uniqueItems: true, items: { type: "bad" } }, [[1]])
  })
})
