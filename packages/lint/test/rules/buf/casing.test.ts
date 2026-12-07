import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { toLowerSnakeCase, toPascalCase, toUpperSnakeCase } from "../../../src/rules/buf/casing.ts"

describe("toPascalCase", () => {
  it.each([
    ["foo_bar", "FooBar"],
    ["fooBar", "FooBar"],
    ["FOO_BAR", "FOOBAR"],
    ["foo.bar-baz qux", "FooBarBazQux"],
    ["  foo  ", "Foo"],
    ["_foo", "Foo"],
    ["Foo", "Foo"],
    ["éa_ß", "ÉaSs".replace("Ss", "ß")],
    ["", ""],
  ])("%s → %s", (input, expected) => expect(toPascalCase(input)).toBe(expected))
})

describe("toLowerSnakeCase", () => {
  it.each([
    ["fooBar", "foo_bar"],
    ["FooBar", "foo_bar"],
    ["fooBAR", "foo_bar"],
    ["FOOBar", "foo_bar"],
    ["foo1Bar", "foo1_bar"],
    ["foo1bar", "foo1bar"],
    ["foo.bar-baz", "foo_bar_baz"],
    ["__foo__", "foo"],
    ["foo__bar", "foo_bar"],
    ["foo_Bar", "foo_bar"],
    ["FOO", "foo"],
    ["ab_c_", "ab_c"],
    ["aBc", "a_bc"],
    ["A", "a"],
    ["", ""],
  ])("%s → %s", (input, expected) => expect(toLowerSnakeCase(input)).toBe(expected))

  it("reads neighbours as Go reads bytes of the UTF-8 text", () => {
    // the byte after a multi-byte rune is a continuation byte, which is not upper case, a digit or a delimiter
    expect(toLowerSnakeCase("aÀb")).toBe("a_àb")
    expect(toLowerSnakeCase("a中B")).toBe("a中b")
    expect(toLowerSnakeCase("a😀Bc")).toBe("a😀_bc")
  })
})

describe("toUpperSnakeCase", () => {
  it.each([
    ["fooBar", "FOO_BAR"],
    ["foo_bar", "FOO_BAR"],
    ["FooBar", "FOO_BAR"],
    ["ß", "ß"],
  ])("%s → %s", (input, expected) => expect(toUpperSnakeCase(input)).toBe(expected))
})

describe("names a conversion keeps", () => {
  it("are returned as they are, as the rune-by-rune conversion returns its own output", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9_]{0,12}$/), (name) => {
        for (const convert of [toPascalCase, toLowerSnakeCase, toUpperSnakeCase]) {
          const once = convert(name)
          expect(convert(once)).toBe(once)
        }
      }),
    )
    expect([toPascalCase("FooBar1"), toLowerSnakeCase("foo_bar1"), toUpperSnakeCase("FOO_BAR1")]).toEqual([
      "FooBar1",
      "foo_bar1",
      "FOO_BAR1",
    ])
  })
})
