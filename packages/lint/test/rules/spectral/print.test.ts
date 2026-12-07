import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { decodePointer, pointerToPath } from "../../../src/rules/spectral/pointer.ts"
import { printValue } from "../../../src/rules/spectral/print.ts"

const require = createRequire(import.meta.url)
const runtime = require("@stoplight/spectral-runtime")
const json = require("@stoplight/json")

class Named {
  readonly kind = "named"
}

describe("printValue", () => {
  it("prints like spectral-runtime", () => {
    const noConstructor = Object.create(Object.create(null)) as object
    const bareFunction = Object.setPrototypeOf(() => 1, null) as object
    const oddConstructor = Object.assign(Object.create(Named.prototype) as object, { constructor: 1 })
    const unnamed = new (Object.defineProperty(
      class {
        readonly kind = "unnamed"
      },
      "name",
      { value: 5 },
    ))()
    const values = [
      oddConstructor,
      unnamed,
      undefined,
      null,
      1,
      "a",
      true,
      [],
      {},
      /a+b/g,
      new Named(),
      new Map(),
      noConstructor,
      () => 1,
      bareFunction,
      Symbol("s"),
    ]
    for (const value of values) expect(printValue(value)).toBe(runtime.printValue(value))
  })
})

describe("pointers", () => {
  it("decode like @stoplight/json", () => {
    for (const pointer of ["#/a~1b/c~0d", "#/a%20b", "#/%E0%A4%A/%20", "#/a%2Fb", "#", "#/", "#//x"])
      expect(pointerToPath(pointer)).toEqual(json.pointerToPath(pointer))
    for (const text of ["a%zz%20", "~01", "%25%E0"]) expect(decodePointer(text)).toBe(json.decodePointer(text))
  })

  it("throw like @stoplight/json", () => {
    for (const pointer of ["a/b", "", "#a"]) expect(() => pointerToPath(pointer)).toThrow(URIError)
  })
})
