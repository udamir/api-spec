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
  typeMismatch,
  typeName,
  unresolved,
  unused,
} from "../../../src/rules/native/messages.ts"

describe("quote", () => {
  it("prints strings as JSON, other values as JSON without extra quotes", () => {
    expect(quote("pets")).toBe('"pets"')
    expect(quote('a "b"')).toBe('"a \\"b\\""')
    expect(quote(42)).toBe("42")
    expect(quote(null)).toBe("null")
    expect(quote(["a", 1])).toBe('["a",1]')
    expect(quote(undefined)).toBe("undefined")
  })

  it("cuts long values with an ellipsis", () => {
    expect(quote("x".repeat(70))).toBe(`"${"x".repeat(59)}…"`)
    expect(quote({ key: "y".repeat(70) })).toBe(`{"key":"${"y".repeat(51)}…`)
  })

  it("joins lists", () => {
    expect(quoteList([])).toBe("")
    expect(quoteList(["a"])).toBe('"a"')
    expect(quoteList(["a", "b", "c"])).toBe('"a", "b" or "c"')
    expect(quoteList(["a", "b"], "and")).toBe('"a" and "b"')
  })
})

describe("templates", () => {
  it("word the common shapes", () => {
    expect(missing("Info", "contact")).toBe('Info has no "contact"')
    expect(empty("Tag", "description")).toBe('Tag has an empty "description"')
    expect(notUnique("Operation ID", "get")).toBe('Operation ID "get" is not unique')
    expect(unused("Security scheme", "key")).toBe('Security scheme "key" is not used')
    expect(notDefined("Tag", "pets")).toBe('Tag "pets" is not defined')
    expect(notDefined("Tag", "pets", 'the root "tags"')).toBe('Tag "pets" is not defined in the root "tags"')
    expect(unresolved("#/a")).toBe('Reference "#/a" does not resolve')
    expect(unresolved("#/a", "no such file")).toBe('Reference "#/a" does not resolve: no such file')
    expect(notCase("Path segment", "Pets", "kebab-case")).toBe('Path segment "Pets" is not kebab-case')
    expect(noMatch("Name", "a b", "^[a-z]+$")).toBe('Name "a b" does not match "^[a-z]+$"')
    expect(typeMismatch("Enum value 1", "a number", "a string")).toBe("Enum value 1 is a number, not a string")
    expect(notAllowed('"$ref" sibling "x"')).toBe('"$ref" sibling "x" is not allowed')
    expect(notAllowed("Body parameter", "in OpenAPI 3")).toBe("Body parameter is not allowed in OpenAPI 3")
  })

  it("names JSON types with their article", () => {
    expect([null, [], {}, "s", 1, true, undefined].map(typeName)).toEqual([
      "null",
      "an array",
      "an object",
      "a string",
      "a number",
      "a boolean",
      "an undefined",
    ])
  })
})

describe("messageStyleProblems", () => {
  it("accepts messages that follow the guide", () => {
    for (const message of [
      'Info has no "contact"',
      '"$ref" sibling "description" is not allowed',
      "2XX response is missing",
      'Tag "it\'s" is not unique',
      "Server's URL is local",
      'Value "a \\"b\\"" is not allowed',
      'Example does not match the schema: "id" is not a string; did you mean "a"?',
    ])
      expect(messageStyleProblems(message), message).toEqual([])
  })

  it("names what a message breaks", () => {
    expect(messageStyleProblems("")).toEqual([
      "is empty or padded with whitespace",
      "does not start with a capital letter, a digit or a quoted name",
    ])
    expect(messageStyleProblems(" Padded")).toContain("is empty or padded with whitespace")
    expect(messageStyleProblems("Two\nlines")).toEqual(["spans several lines"])
    expect(messageStyleProblems("lower case")).toEqual([
      "does not start with a capital letter, a digit or a quoted name",
    ])
    expect(messageStyleProblems("Ends with a period.")).toEqual(["ends with a period"])
    expect(messageStyleProblems("It should be there")).toEqual(['says "should"'])
    expect(messageStyleProblems("Redocly says so")).toEqual(["names a vendor"])
    expect(messageStyleProblems("Info has no `contact`")).toEqual(["quotes with backticks"])
    expect(messageStyleProblems("Info has no 'contact'")).toEqual(["quotes with single quotes"])
    expect(messageStyleProblems("Info has no “contact”")).toEqual(["quotes with typographic quotes"])
    expect(messageStyleProblems('Info has no "contact')).toEqual(["has unbalanced double quotes"])
    expect(messageStyleProblems("One sentence. Another one")).toEqual(["has more than one sentence"])
    expect(messageStyleProblems('Value "a. B" is fine')).toEqual([])
    expect(messageStyleProblems('Prefix "should" or "Redocly" or "\'x\'" is quoted')).toEqual([])
  })
})
