// Reading the linter's ignore file: documents to rules to JSON Pointers (RFC 6901) in URI fragment form (RFC 3986).

import { describe, expect, it } from "vite-plus/test"
import { pointerProblem, readIgnoreFile, sourceOf } from "../../../src/config/ignore/read.ts"

const FILE = "/p/.aspec-lint-ignore.yaml"

/** RFC 6901 §6: the URI fragment identifiers of the example document and the tokens they name. */
const RFC6901: readonly (readonly [string, readonly string[]])[] = [
  ["#", []],
  ["#/foo", ["foo"]],
  ["#/foo/0", ["foo", "0"]],
  ["#/", [""]],
  ["#/a~1b", ["a/b"]],
  ["#/c%25d", ["c%d"]],
  ["#/e%5Ef", ["e^f"]],
  ["#/g%7Ch", ["g|h"]],
  ["#/i%5Cj", ["i\\j"]],
  ["#/k%22l", ['k"l']],
  ["#/%20", [" "]],
  ["#/m~0n", ["m~n"]],
]

describe("reading an ignore file", () => {
  it("reads every pointer of RFC 6901's URI fragment examples to its tokens", () => {
    const text = `api.yaml:\n  rule:\n${RFC6901.map(([pointer]) => `    - "${pointer}"`).join("\n")}\n`
    const read = readIgnoreFile(FILE, text)
    expect(read.notes).toEqual([])
    expect(read.entries.map((entry) => [entry.pointer, entry.suppression.path])).toEqual(RFC6901)
  })

  it("gives exact suppressions of the written rule at the resolved document", () => {
    const read = readIgnoreFile(FILE, "api/pets.yaml:\n  info-contact: ['#/info']\n  spectral:oas3-schema: ['#']\n")
    expect(read.entries).toEqual([
      {
        ignoreFile: FILE,
        file: "api/pets.yaml",
        source: "/p/api/pets.yaml",
        rule: "info-contact",
        pointer: "#/info",
        suppression: { source: "/p/api/pets.yaml", path: ["info"], rules: ["info-contact"] },
      },
      {
        ignoreFile: FILE,
        file: "api/pets.yaml",
        source: "/p/api/pets.yaml",
        rule: "spectral:oas3-schema",
        pointer: "#",
        suppression: { source: "/p/api/pets.yaml", path: [], rules: ["spectral:oas3-schema"] },
      },
    ])
  })

  it("keeps one entry per document, rule and path, whatever the spelling of the pointer", () => {
    const read = readIgnoreFile(FILE, "a.yaml:\n  r: ['#/a b', '#/a%20b', '#/a%20b']\n")
    expect(read.entries.map((entry) => entry.pointer)).toEqual(["#/a b"])
  })

  it("names documents by a path relative to its directory, a file URL or another URL", () => {
    expect(sourceOf("/p", "../q/a.yaml")).toBe("/q/a.yaml")
    expect(sourceOf("/p", "/abs/a.yaml")).toBe("/abs/a.yaml")
    expect(sourceOf("/p", "file:///x/a%20b.yaml")).toBe("/x/a b.yaml")
    expect(sourceOf("/p", "https://example.com/api.yaml")).toBe("https://example.com/api.yaml")
    const read = readIgnoreFile(FILE, "https://example.com/api.yaml:\n  r: ['#/paths']\n")
    expect(read.entries[0]?.suppression).toEqual({
      source: "https://example.com/api.yaml",
      path: ["paths"],
      rules: ["r"],
    })
  })

  it("has no entries for an empty file or an empty mapping", () => {
    expect(readIgnoreFile(FILE, "")).toEqual({ file: FILE, entries: [], notes: [] })
    expect(readIgnoreFile(FILE, "{}\n")).toEqual({ file: FILE, entries: [], notes: [] })
    expect(readIgnoreFile(FILE, "# nothing\n")).toEqual({ file: FILE, entries: [], notes: [] })
  })

  it("reads nothing from a file that is not YAML, with a note at the error's line", () => {
    const read = readIgnoreFile(FILE, "a.yaml:\n  r: ['#/a'\n")
    expect(read.entries).toEqual([])
    expect(read.notes).toHaveLength(1)
    expect(read.notes[0]).toMatch(/^line \d+: not read: /)
    expect(readIgnoreFile(FILE, "a: 1\na: 2\n").notes[0]).toMatch(/^line 2: not read: /)
  })

  it("leaves out what is not of its shape, each with a note at its line, and reads the rest", () => {
    const text = [
      "- a.yaml", // 1
    ].join("\n")
    expect(readIgnoreFile(FILE, text).notes).toEqual(["line 1: not a mapping of documents to rules"])
    const shapes = [
      "a.yaml: [r]", // 1
      "b.yaml:", // 2
      "  r: '#/x'", // 3
      "  \"\": ['#/x']", // 4
      "  s:", // 5
      "    - 1", // 6
      "    - paths", // 7
      "    - '#paths'", // 8
      "    - '#/a%2'", // 9
      "    - '#/a%FF'", // 10
      "    - '#/a~2'", // 11
      "    - '#/ok'", // 12
      "",
    ].join("\n")
    const read = readIgnoreFile(FILE, shapes)
    expect(read.notes).toEqual([
      'line 1: "a.yaml": not a mapping of rules to pointers',
      'line 3: "b.yaml" r: not a list of pointers',
      'line 4: "b.yaml": a rule without a name',
      'line 6: "b.yaml" s: pointer 1 is not a string',
      `line 7: "b.yaml" s: pointer "paths" is not a URI fragment ('#/…', '#' for the root)`,
      `line 8: "b.yaml" s: pointer "#paths" is not a JSON Pointer: it must start with '#/' ('#' for the root)`,
      'line 9: "b.yaml" s: pointer "#/a%2" has a \'%\' that does not start a percent-encoded octet',
      'line 10: "b.yaml" s: pointer "#/a%FF" has percent-encoded octets that are not UTF-8',
      "line 11: \"b.yaml\" s: pointer \"#/a~2\" has a '~' that is not '~0' or '~1'",
    ])
    expect(read.entries.map((entry) => entry.pointer)).toEqual(["#/ok"])
  })

  it("names what is wrong with a pointer", () => {
    expect(pointerProblem("#")).toBeUndefined()
    expect(pointerProblem("#/a~0~1")).toBeUndefined()
    expect(pointerProblem("/a")).toContain("not a URI fragment")
  })
})
