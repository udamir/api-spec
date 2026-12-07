import { describe, expect, it } from "vite-plus/test"
import { BINARY, callMethod, lessThan, looseEquals, member, plus, toPrimitive, UNARY } from "../../src/query/js-ops.ts"

const op = (name: string): ((a: unknown, b: unknown) => unknown) => {
  const fn = BINARY[name]
  if (fn === undefined) throw new Error(name)
  return fn
}

describe("JavaScript semantics over JSON values", () => {
  it("converts containers to primitives as String() does", () => {
    expect(toPrimitive([1, [2, null], "a"])).toBe(String([1, [2, null], "a"]))
    expect(toPrimitive({ a: 1 })).toBe("[object Object]")
    expect(toPrimitive(5)).toBe(5)
  })

  it("compares loosely as ==", () => {
    const cases: [unknown, unknown][] = [
      [null, undefined],
      [null, 0],
      [undefined, ""],
      [1, "1"],
      ["1", 1],
      [true, 1],
      ["", 0],
      ["a", "a"],
      ["a", "b"],
      [[1], 1],
      [[1, 2], "1,2"],
      [{}, "[object Object]"],
      [Number.NaN, Number.NaN],
      [false, "0"],
    ]
    // oxlint-disable-next-line eqeqeq -- the oracle is JavaScript's own ==
    for (const [a, b] of cases) expect(looseEquals(a, b), `${String(a)} == ${String(b)}`).toBe(a == b)
    const object = {}
    expect(looseEquals(object, object)).toBe(true)
    expect(looseEquals({}, {})).toBe(false)
  })

  it("orders as < and adds as +", () => {
    expect(lessThan("a", "b")).toBe(true)
    expect(lessThan("10", "9")).toBe(true)
    expect(lessThan(10, "9")).toBe(false)
    expect(lessThan(undefined, 1)).toBe(false)
    expect(lessThan([1], 2)).toBe(true)
    expect(plus(1, 2)).toBe(3)
    expect(plus("a", 1)).toBe("a1")
    expect(plus(1, [2])).toBe("12")
    expect(plus(true, null)).toBe(1)
  })

  it("implements every binary operator", () => {
    const cases: [string, unknown, unknown, unknown][] = [
      ["==", 1, "1", true],
      ["!=", 1, "1", false],
      ["===", 1, "1", false],
      ["!==", 1, "1", true],
      ["<", 1, 2, true],
      [">", 1, 2, false],
      ["<=", 2, 2, true],
      ["<=", "b", "a", false],
      [">=", 2, 3, false],
      [">=", "b", "a", true],
      ["<=", undefined, 1, false],
      ["+", 1, 2, 3],
      ["-", 5, "2", 3],
      ["*", 2, 3, 6],
      ["/", 6, 3, 2],
      ["%", 7, 4, 3],
      ["**", 2, 3, 8],
      ["|", 5, 2, 7],
      ["&", 6, 3, 2],
      ["^", 6, 3, 5],
      ["<<", 1, 3, 8],
      [">>", -16, 2, -4],
      [">>>", -1, 28, 15],
    ]
    for (const [name, a, b, result] of cases) expect(op(name)(a, b), name).toBe(result)
  })

  it("implements every unary operator", () => {
    expect(UNARY["!"]?.(0)).toBe(true)
    expect(UNARY["-"]?.("2")).toBe(-2)
    expect(UNARY["+"]?.("2")).toBe(2)
    expect(UNARY["~"]?.(0)).toBe(-1)
    expect(UNARY["void"]?.(1)).toBeUndefined()
  })
})

describe("member", () => {
  it("reads own members, lengths and string indexes", () => {
    expect(member({ a: 1 }, "a")).toBe(1)
    expect(member([5, 6], 1)).toBe(6)
    expect(member([5, 6], "length")).toBe(2)
    expect(member("abc", "length")).toBe(3)
    expect(member("abc", "1")).toBe("b")
    expect(member("abc", "01")).toBeUndefined()
    expect(member("abc", "x")).toBeUndefined()
    expect(member(5, "x")).toBeUndefined()
    expect(member({ a: 1 }, "toString")).toBeUndefined()
    expect(member({ constructor: 3 }, "constructor")).toBe(3)
  })

  it("gives constructor.name like JavaScript, except for null-prototype objects", () => {
    expect(member(member([], "constructor"), "name")).toBe("Array")
    expect(member(member({}, "constructor"), "name")).toBe("Object")
    expect(member(member("s", "constructor"), "name")).toBe("String")
    expect(member(member(1, "constructor"), "name")).toBe("Number")
    expect(member(member(true, "constructor"), "name")).toBe("Boolean")
    expect(member(Object.create(null) as object, "constructor")).toBeUndefined()
  })

  it("throws on null and undefined", () => {
    expect(() => member(null, "a")).toThrow(TypeError)
    expect(() => member(undefined, "a")).toThrow("Cannot read properties of undefined (reading 'a')")
  })
})

describe("callMethod", () => {
  it("calls allowed methods of strings, numbers, booleans, arrays and regular expressions", () => {
    expect(callMethod("abc", "startsWith", ["a"])).toBe(true)
    expect(callMethod("abc", "match", [/b/])).toMatchObject({ 0: "b", index: 1 })
    expect(callMethod(1.5, "toFixed", [0])).toBe("2")
    expect(callMethod(true, "toString", [])).toBe("true")
    expect(callMethod([1, 2], "includes", [2])).toBe(true)
    expect(callMethod(/a/, "test", ["cat"])).toBe(true)
  })

  it("refuses other methods, members that are data, and other receivers", () => {
    expect(() => callMethod([1], "push", [2])).toThrow("push is not an allowed method")
    expect(() => callMethod({ f: 1 }, "f", [])).toThrow("f is not a function")
    expect(() => callMethod({}, "hasOwnProperty", ["a"])).toThrow("not an allowed method")
    expect(() => callMethod(null, "toString", [])).toThrow("not an allowed method")
  })
})
