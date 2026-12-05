import { describe, it } from "vite-plus/test"
import { expectParity } from "../test/oracle.ts"

describe("number keywords", () => {
  const numbers = [-3, -1, 0, 0.5, 1, 2, 3, 4.5, 10, 1e21, Number.NaN, Infinity, "3"]

  it("checks limits, multiples and number formats", () => {
    expectParity({ minimum: 0, maximum: 3 }, numbers)
    expectParity({ exclusiveMinimum: 0, exclusiveMaximum: 3 }, numbers, ["draft7", "draft2019-09", "draft2020-12"])
    expectParity({ minimum: 0, exclusiveMinimum: true, maximum: 3, exclusiveMaximum: true }, numbers, ["draft4"])
    expectParity({ minimum: 0, exclusiveMinimum: false, maximum: 3, exclusiveMaximum: false }, numbers, ["draft4"])
    expectParity({ multipleOf: 0.5 }, numbers)
    expectParity({ multipleOf: 2 }, [4, 5, 1e21])
    expectParity({ format: "int32" }, [1, 1.5, 2 ** 31, -(2 ** 31), "a"])
    expectParity({ format: "int64" }, [1, 1.5])
    expectParity({ format: "double", type: "number" }, [1, "a"])
    expectParity({ minimum: 0, maximum: 3, multipleOf: 2, format: "int32" }, numbers)
  })
})

describe("string keywords", () => {
  const strings = ["", "a", "ab", "abc", "😀😀", "2020-01-01", "2020-02-30", "x@y.z", 3]

  it("checks lengths, patterns and formats", () => {
    expectParity({ minLength: 1, maxLength: 2 }, strings)
    expectParity({ pattern: "^a" }, strings)
    expectParity({ properties: { a: { pattern: "^a" }, b: { pattern: "^a" } } }, [{ a: "a", b: "b" }])
    expectParity({ format: "date" }, strings)
    expectParity({ format: "email", minLength: 4, pattern: "z$" }, strings)
    expectParity({ format: "password" }, strings)
    expectParity({ format: "no-such-format" }, strings)
  })

  it("checks format limits", () => {
    const dates = ["2020-01-01", "2020-06-01", "2021-01-01", "x"]
    expectParity({ format: "date", formatMinimum: "2020-02-01", formatMaximum: "2020-12-31" }, dates)
    expectParity({ format: "date", formatExclusiveMinimum: "2020-06-01", formatExclusiveMaximum: "2021-01-01" }, dates)
    expectParity({ format: "time", formatMaximum: "12:00:00" }, ["11:00:00", "13:00:00", "x"])
    expectParity({ format: "date-time", formatMinimum: "2020-01-01T00:00:00Z" }, [
      "2019-01-01T00:00:00Z",
      "2021-01-01T00:00:00Z",
    ])
    expectParity({ format: "unknown", formatMaximum: "a" }, ["b"])
    expectParity({ format: "password", formatMaximum: "a" }, ["b"])
  })
})
