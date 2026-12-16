import { describe, expect, it } from "vite-plus/test"
import {
  empty,
  messageStyleProblems,
  missing,
  noMatch,
  notAllowed,
  notCase,
  notDefined,
  notUnique,
  quote,
  quoteList,
  STYLE_CHECKS,
  typeMismatch,
  typeName,
  unresolved,
  unused,
} from "../../../src/native/catalog/messages.ts"

describe("message helpers", () => {
  it("quote values and lists", () => {
    expect(quote("a")).toBe('"a"')
    expect(quote("x".repeat(70))).toBe(`"${"x".repeat(59)}…"`)
    expect(quote(42)).toBe("42")
    expect(quote(undefined)).toBe("undefined")
    expect(quote(Array.from({ length: 30 }, (_, index) => index))).toMatch(/…$/)
    expect(quoteList([])).toBe("")
    expect(quoteList(["a"])).toBe('"a"')
    expect(quoteList(["a", "b", "c"], "and")).toBe('"a", "b" and "c"')
  })

  it("word the common shapes", () => {
    expect(missing("Info", "contact")).toBe('Info has no "contact"')
    expect(empty("Tag", "description")).toBe('Tag has an empty "description"')
    expect(notUnique("Operation ID", "a")).toBe('Operation ID "a" is not unique')
    expect(unused("Security scheme", "k")).toBe('Security scheme "k" is not used')
    expect(notDefined("Tag", "t")).toBe('Tag "t" is not defined')
    expect(notDefined("Tag", "t", 'the root "tags"')).toBe('Tag "t" is not defined in the root "tags"')
    expect(unresolved("#/a")).toBe('Reference "#/a" does not resolve')
    expect(unresolved("#/a", "no file")).toBe('Reference "#/a" does not resolve: no file')
    expect(notCase("Path segment", "Pets", "kebab-case")).toBe('Path segment "Pets" is not kebab-case')
    expect(noMatch("Name", "a b", "^a$")).toBe('Name "a b" does not match "^a$"')
    expect(typeMismatch("Enum value 1", "a number", "a string")).toBe("Enum value 1 is a number, not a string")
    expect(notAllowed('"x"')).toBe('"x" is not allowed')
    expect(notAllowed('"x"', "here")).toBe('"x" is not allowed here')
    expect([null, [], {}, undefined, "s", 1].map(typeName)).toEqual([
      "null",
      "an array",
      "an object",
      "an undefined",
      "a string",
      "a number",
    ])
  })
})

describe("messageStyleProblems", () => {
  it("accepts messages that follow the style guide", () => {
    expect(messageStyleProblems('Info has no "contact"')).toEqual([])
    expect(messageStyleProblems('"should" is a quoted word here')).toEqual([])
  })

  it("lists every broken rule", () => {
    expect(messageStyleProblems("")).toContain("is empty or padded with whitespace")
    expect(messageStyleProblems("a\nb.")).toEqual([
      "spans several lines",
      "does not start with a capital letter, a digit or a quoted name",
      "ends with a period",
    ])
    expect(messageStyleProblems("It should be `x` or 'y' or “z”")).toEqual([
      'says "should"',
      "quotes with backticks",
      "quotes with single quotes",
      "quotes with typographic quotes",
    ])
    expect(messageStyleProblems('One "a two')).toEqual(["has unbalanced double quotes"])
    expect(messageStyleProblems("One. Two")).toEqual(["has more than one sentence"])
  })

  it("takes other checks", () => {
    expect(messageStyleProblems("x", [STYLE_CHECKS[0]!])).toEqual([])
  })
})
