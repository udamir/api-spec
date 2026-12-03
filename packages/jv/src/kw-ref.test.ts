import { describe, it } from "vite-plus/test"
import { expectParity } from "../test/oracle.ts"

const values = [
  null,
  1,
  "a",
  [],
  [1, [2, "x"]],
  { a: 1 },
  { a: { a: "x" } },
  { children: [{ children: [] }, { name: 1 }] },
]

describe("references", () => {
  it("inlines targets without references and calls the others", () => {
    expectParity({ properties: { a: { $ref: "#/definitions/n" } }, definitions: { n: { type: "number" } } }, values)
    expectParity({ properties: { a: { $ref: "#" } }, type: "object" }, values)
    expectParity(
      {
        properties: { a: { $ref: "#/definitions/c" } },
        definitions: { a: { type: "integer" }, b: { $ref: "#/definitions/a" }, c: { $ref: "#/definitions/b" } },
      },
      values,
    )
    expectParity(
      {
        $ref: "#/definitions/t",
        definitions: {
          t: { properties: { children: { items: { $ref: "#/definitions/t" } }, name: { type: "string" } } },
        },
      },
      values,
    )
    expectParity(
      {
        anyOf: [{ $ref: "#/definitions/t" }, { type: "string" }],
        definitions: { t: { type: "array", items: { $ref: "#/definitions/t" } } },
      },
      values,
    )
    expectParity({ $ref: "#/definitions/a", type: "object", definitions: { a: { required: ["a"] } } }, values)
  })

  it("resolves ids, anchors and added schemas", () => {
    expectParity(
      {
        $id: "http://x.test/root.json",
        properties: { a: { $ref: "item.json" } },
        definitions: { i: { $id: "item.json", type: "string" } },
      },
      values,
      ["draft7", "draft2020-12"],
    )
    expectParity({ properties: { a: { $ref: "#foo" } }, $defs: { f: { $anchor: "foo", type: "number" } } }, values, [
      "draft2020-12",
    ])
    expectParity({ properties: { a: { $ref: "http://x.test/other.json#/definitions/s" } } }, values, ["draft7"], {
      "http://x.test/other.json": { definitions: { s: { $ref: "#/definitions/t" }, t: { type: "string" } } },
    })
    expectParity({ properties: { a: { $ref: "missing.json" } } }, values, ["draft7"])
    expectParity({ $ref: "#/definitions/a", definitions: { a: { $ref: "#/definitions/a" } } }, values, ["draft7"])
  })

  it("follows dynamic and recursive references as Ajv does", () => {
    const tree = {
      $dynamicAnchor: "node",
      type: "object",
      properties: { data: true, children: { type: "array", items: { $dynamicRef: "#node" } } },
    }
    expectParity(tree, [{ children: [{ children: 1 }] }, { children: [{ data: 1 }] }], ["draft2020-12"])
    expectParity(
      { $recursiveAnchor: true, type: "object", properties: { c: { $recursiveRef: "#" } } },
      [{ c: { c: 1 } }, { c: {} }],
      ["draft2019-09"],
    )
    expectParity(
      { properties: { c: { $dynamicRef: "#missing" } }, type: "object", minProperties: 1 },
      [{ c: {} }, { c: { c: { x: 1 } } }],
      ["draft2020-12"],
    )
    expectParity({ $dynamicRef: "#/x" }, [1], ["draft2020-12"])
  })
})

describe("reference chains", () => {
  it("follows a pointer chain into a whole resource and stops at a fragment-only reference", () => {
    const schemas = { "http://x.test/s.json": { type: "string" } }
    expectParity(
      { properties: { a: { $ref: "#/definitions/x" } }, definitions: { x: { $ref: "http://x.test/s.json" } } },
      [{ a: 1 }, { a: "s" }],
      ["draft7"],
      schemas,
    )
    expectParity(
      { properties: { a: { $ref: "#/definitions/x" } }, definitions: { x: { $ref: "#" } }, type: "object" },
      [{ a: 1 }, { a: {} }],
      ["draft7"],
    )
  })
})
