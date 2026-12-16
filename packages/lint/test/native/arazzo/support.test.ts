import { describe, expect, it } from "vite-plus/test"
import {
  componentOf,
  componentReference,
  groupOf,
  minorOf,
  objectOf,
  resolvedItem,
  stringOf,
} from "../../../src/native/arazzo/support.ts"

const root = { components: { parameters: { p: { name: "p" }, bad: 1 } } }

describe("Arazzo support", () => {
  it("reads the minor version", () => {
    expect([
      minorOf({ arazzo: "1.0.1" }),
      minorOf({ arazzo: "1.0" }),
      minorOf({ arazzo: "1.1.0" }),
      minorOf({ arazzo: "1.00" }),
      minorOf({}),
    ]).toEqual([0, 0, 1, 1, 1])
  })

  it("reads component references and the components they name", () => {
    expect(componentReference("$components.parameters.a.b")).toEqual({ type: "parameters", name: "a.b" })
    expect(componentReference("$components.inputs.a")).toBeUndefined()
    expect(componentReference(3)).toBeUndefined()
    expect(componentOf(root, "$components.parameters.p")).toEqual({ name: "p" })
    expect(componentOf(root, "$components.parameters.bad")).toBeUndefined()
    expect(componentOf(root, "$inputs.p")).toBeUndefined()
    expect(resolvedItem(root, { name: "q" })).toEqual({ name: "q" })
    expect(resolvedItem(root, { reference: "$components.parameters.p" })).toEqual({ name: "p" })
    expect(stringOf({ a: 1 }, "a")).toEqual([])
  })

  it("reads node values and capture groups", () => {
    expect([objectOf({ value: { a: 1 } }), objectOf({ value: [1] }), objectOf({ value: "x" })]).toEqual([
      { a: 1 },
      {},
      {},
    ])
    const match = /^(a)(b)?$/u.exec("a") as RegExpExecArray
    expect([groupOf(match, 1), groupOf(match, 2)]).toEqual(["a", ""])
  })
})
