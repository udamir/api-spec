// Writing the linter's ignore file: problems by document, rule and pointer, sorted by code point; a generation keeps the
// entries of documents it did not lint.

import { describe, expect, it } from "vite-plus/test"
import { readIgnoreFile } from "../../../src/config/ignore/read.ts"
import { fragmentOf, ruleOf, writeIgnoreFile } from "../../../src/config/ignore/write.ts"

const FILE = "/p/.aspec-lint-ignore.yaml"

describe("pointers and rules as written", () => {
  it("writes paths as JSON Pointers in URI fragment form, as RFC 6901's examples spell them", () => {
    expect(fragmentOf([])).toBe("#")
    expect(fragmentOf(["foo", 0])).toBe("#/foo/0")
    expect(fragmentOf([""])).toBe("#/")
    expect(fragmentOf(["a/b"])).toBe("#/a~1b")
    expect(fragmentOf(["c%d"])).toBe("#/c%25d")
    expect(fragmentOf(["e^f"])).toBe("#/e%5Ef")
    expect(fragmentOf(["g|h"])).toBe("#/g%7Ch")
    expect(fragmentOf(["i\\j"])).toBe("#/i%5Cj")
    expect(fragmentOf(['k"l'])).toBe("#/k%22l")
    expect(fragmentOf([" "])).toBe("#/%20")
    expect(fragmentOf(["m~n"])).toBe("#/m~0n")
  })

  it("writes a tool's result under <tool>:<code>, a native result under its code", () => {
    expect(ruleOf({ code: "info-contact", path: [] })).toBe("info-contact")
    expect(ruleOf({ code: "oas3-schema", tool: "spectral", path: [] })).toBe("spectral:oas3-schema")
  })
})

describe("generating an ignore file", () => {
  it("writes every problem with a file at its document, rule and pointer, each level sorted by code point", () => {
    const { text, problems } = writeIgnoreFile(FILE, undefined, [
      {
        document: "/p/b.yaml",
        problems: [
          { code: "z-rule", source: "/p/b.yaml", path: ["paths", "/pets", "get"] },
          { code: "a-rule", source: "/p/b.yaml", path: ["info"] },
          { code: "a-rule", source: "/p/b.yaml", path: [] },
          { code: "a-rule", source: "/p/b.yaml", path: [] },
          { code: "oas3-schema", tool: "spectral", source: "/p/b.yaml", path: ["info"] },
          { code: "parser", path: [] },
        ],
      },
      { document: "/p/a.yaml", problems: [{ code: "r", source: "/q/shared.yaml", path: ["x"] }] },
      { document: "/p/c.yaml", problems: [{ code: "r", source: "https://example.com/c.yaml", path: ["y"] }] },
    ])
    expect(problems).toBe(7)
    expect(text).toBe(
      [
        "../q/shared.yaml:",
        "  r:",
        '    - "#/x"',
        "b.yaml:",
        "  a-rule:",
        '    - "#"',
        '    - "#/info"',
        "  spectral:oas3-schema:",
        '    - "#/info"',
        "  z-rule:",
        '    - "#/paths/~1pets/get"',
        "https://example.com/c.yaml:",
        "  r:",
        '    - "#/y"',
        "",
      ].join("\n"),
    )
  })

  it("replaces the entries of the linted documents and keeps those of the others, as written", () => {
    const previous = readIgnoreFile(FILE, "a.yaml:\n  old: ['#/a']\nb.yaml:\n  kept: ['#/b%20c']\n")
    const { text } = writeIgnoreFile(FILE, previous, [
      { document: "/p/a.yaml", problems: [{ code: "new", source: "/p/a.yaml", path: ["a"] }] },
      { document: "/p/c.yaml", problems: [{ code: "kept", source: "/p/b.yaml", path: ["b c"] }] },
    ])
    expect(text).toBe('a.yaml:\n  new:\n    - "#/a"\nb.yaml:\n  kept:\n    - "#/b%20c"\n')
  })

  it("writes an empty mapping when nothing is left", () => {
    expect(writeIgnoreFile(FILE, undefined, []).text).toBe("{}\n")
  })

  it("reads back what it writes", () => {
    const paths = [[], ["a/b", "m~n"], ["c%d", " ", 'k"l'], ["paths", "/pets/{id}", "get", "responses", "200"]]
    const { text } = writeIgnoreFile(FILE, undefined, [
      { document: "/p/a.yaml", problems: paths.map((path) => ({ code: "r", source: "/p/a b.yaml", path })) },
    ])
    const read = readIgnoreFile(FILE, text)
    expect(read.notes).toEqual([])
    expect(read.entries.map((entry) => [entry.source, entry.suppression.path])).toEqual(
      [...paths]
        .map((path) => ["/p/a b.yaml", path.map(String)])
        .sort((a, b) => (fragmentOf(a[1] as string[]) < fragmentOf(b[1] as string[]) ? -1 : 1)),
    )
  })
})
