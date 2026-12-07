// Redocly's `.redocly.lint-ignore.yaml` read into alias-aware exact suppressions, and written as Redocly's
// `--generate-ignore-file` writes it.

import { loadCatalog, type Catalog } from "../../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { ignoreFileText, loadIgnoreFile, REDOCLY_IGNORE_FILE } from "../../../src/config/ignore/lazy.ts"
import { isAbsoluteUrl, redoclyPath, redoclyPointer } from "../../../src/config/ignore/redocly.ts"
import { yamlScalar } from "../../../src/config/ignore/scalar.ts"

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

const FILE = `/repo/${REDOCLY_IGNORE_FILE}`

const missing = (): Promise<string> =>
  Promise.reject(Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }))

const read = (text: string | (() => Promise<string>)) =>
  loadIgnoreFile(FILE, { catalog, io: { readFile: typeof text === "string" ? () => Promise.resolve(text) : text } })

describe("Redocly pointers", () => {
  it("are `#/` and the path's tokens escaped with ~0 and ~1 only", () => {
    expect(redoclyPointer([])).toBe("#/")
    expect(redoclyPointer(["paths", "/a~b", "get", 0, "x y%20"])).toBe("#/paths/~1a~0b/get/0/x y%20")
  })

  it("read back without percent-decoding; `#`, `#/` and `` are the root", () => {
    expect(redoclyPath("#/paths/~1a~0b/get/0/x y%20")).toEqual(["paths", "/a~b", "get", "0", "x y%20"])
    expect(redoclyPath("#/")).toEqual([])
    expect(redoclyPath("#")).toEqual([])
    expect(redoclyPath("")).toEqual([])
    expect(redoclyPath("/info/title")).toEqual(["info", "title"])
    expect(redoclyPath("#info")).toEqual(["info"])
  })

  it("keep URLs as file names", () => {
    expect(["https://x/a.yaml", "http://x", "file:///a", "data:,x", "/a", "a.yaml"].map(isAbsoluteUrl)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
    ])
  })
})

describe("YAML scalars", () => {
  it("are plain when nothing else reads them differently", () => {
    const plain = [
      "openapi.yaml",
      "../a b/c.json",
      "https://x.io/a.avsc",
      "operation-summary",
      "a:b",
      "it's",
      "<STDIN>",
    ]
    expect(plain.map(yamlScalar)).toEqual(plain)
  })

  it("are quoted when they start an indicator, hold `: ` or ` #`, end in `:` or a space, or read as another type", () => {
    const quoted = [
      "#/paths",
      "-a",
      "a: b",
      "a #b",
      "a:",
      "a ",
      "true",
      "no",
      "1.5",
      "0x1F",
      "12:30",
      "~",
      ".nan",
      "'a",
    ]
    expect(quoted.map(yamlScalar)).toEqual(quoted.map((text) => `'${text.replaceAll("'", "''")}'`))
    expect(yamlScalar("")).toBe("''")
    expect(yamlScalar("a\nb\u0001")).toBe('"a\\nb\\u0001"')
  })
})

describe("reading an ignore file", () => {
  it("gives exact suppressions at the resolved file and the pointer's path, with alias-aware rule names", async () => {
    const text = [
      "# comment",
      "openapi.yaml:",
      "  security-defined:",
      "    - '#/paths/~1pets/get'",
      "  struct:",
      "    - '#/'",
      "  rule/my-assertion:",
      "    - '#/info'",
      "https://example.com/a.yaml:",
      "  operation-summary:",
      "    - '#/paths/~1x/get/summary'",
      "",
    ].join("\n")
    const file = await read(text)
    expect(file?.notes).toEqual([])
    expect(file?.format).toBe("redocly")
    expect(file?.entries.map((entry) => [entry.file, entry.source, entry.rule, entry.pointer])).toEqual([
      ["openapi.yaml", "/repo/openapi.yaml", "security-defined", "#/paths/~1pets/get"],
      ["openapi.yaml", "/repo/openapi.yaml", "struct", "#/"],
      ["openapi.yaml", "/repo/openapi.yaml", "rule/my-assertion", "#/info"],
      ["https://example.com/a.yaml", "https://example.com/a.yaml", "operation-summary", "#/paths/~1x/get/summary"],
    ])
    expect(file?.entries.map((entry) => entry.suppression)).toEqual([
      {
        source: "/repo/openapi.yaml",
        path: ["paths", "/pets", "get"],
        rules: [
          "security-defined",
          "operation-security-defined",
          "operation-security-required",
          "server-security-defined",
        ],
      },
      { source: "/repo/openapi.yaml", path: [], rules: ["struct", "document-schema"] },
      { source: "/repo/openapi.yaml", path: ["info"], rules: ["rule/my-assertion"] },
      { source: "https://example.com/a.yaml", path: ["paths", "/x", "get", "summary"], rules: ["operation-summary"] },
    ])
    expect(file?.entries.every((entry) => entry.ignoreFile === FILE)).toBe(true)
  })

  it("is undefined when the file does not exist; an empty file has no entries", async () => {
    expect(await read(missing)).toBeUndefined()
    expect(await read("")).toEqual({ file: FILE, format: "redocly", entries: [], notes: [] })
    expect(await read("# only a comment\n")).toMatchObject({ entries: [], notes: [] })
  })

  it("notes what Redocly skips: unreadable files, syntax errors, entries of another shape", async () => {
    expect((await read(() => Promise.reject(new Error("EACCES"))))?.notes).toEqual(["not read: EACCES"])
    expect((await read(() => Promise.reject("odd")))?.notes).toEqual(["not read: odd"])
    expect((await read("a: [\n"))?.notes[0]).toMatch(/^not read: /)
    expect((await read("- a\n"))?.notes).toEqual(["the file is a list, not a map of files: ignored"])
    expect((await read("'7'\n"))?.notes).toEqual(["the file is string, not a map of files: ignored"])
    const shapes = await read("a.yaml: 3\nb.yaml: null\nc.yaml:\n  r: x\n  s:\n    - 1\n    - '#/ok'\n")
    expect(shapes?.notes).toEqual([
      "'a.yaml' maps to number, not to rule ids: ignored",
      "'b.yaml' maps to null, not to rule ids: ignored",
      "'c.yaml' rule 'r' maps to string, not to a list of pointers: ignored",
      "'c.yaml' rule 's' lists pointers that are not strings: ignored",
    ])
    expect(shapes?.entries.map((entry) => entry.pointer)).toEqual(["#/ok"])
  })

  it("loads the catalog itself when none is given", async () => {
    const file = await loadIgnoreFile(FILE, { io: { readFile: () => Promise.resolve("a.yaml:\n  struct: ['#/']\n") } })
    expect(file?.entries[0]?.suppression.rules).toEqual(["struct", "document-schema"])
  })
})

const problem = (code: string, source: string | undefined, path: (string | number)[]) => ({ code, source, path })

describe("generating an ignore file", () => {
  it("writes every problem at its file, rule and pointer, relative to the file's directory, with Redocly's banner", async () => {
    const { text, problems } = await ignoreFileText(FILE, undefined, [
      {
        document: "/repo/api/openapi.yaml",
        problems: [
          problem("operation-summary", "/repo/api/openapi.yaml", ["paths", "/pets", "get", "summary"]),
          problem("operation-summary", "/repo/api/openapi.yaml", ["paths", "/pets", "post", "summary"]),
          problem("operation-summary", "/repo/api/openapi.yaml", ["paths", "/pets", "get", "summary"]),
          problem("no-unresolved-refs", "/repo/schemas/pet.yaml", []),
          problem("struct", "https://example.com/a.avsc", []),
          problem("parser", undefined, []),
          problem("x", "<STDIN>", ["info"]),
        ],
      },
    ])
    expect(problems).toBe(6)
    expect(text).toBe(
      [
        "# This file instructs Redocly's linter to ignore the rules contained for specific parts of your API.",
        "# See https://redocly.com/docs/cli/ for more information.",
        "api/openapi.yaml:",
        "  operation-summary:",
        "    - '#/paths/~1pets/get/summary'",
        "    - '#/paths/~1pets/post/summary'",
        "schemas/pet.yaml:",
        "  no-unresolved-refs:",
        "    - '#/'",
        "https://example.com/a.avsc:",
        "  struct:",
        "    - '#/'",
        "<STDIN>:",
        "  x:",
        "    - '#/info'",
        "",
      ].join("\n"),
    )
  })

  it("keeps the entries of other files and replaces those of the linted documents", async () => {
    const previous = "a.yaml:\n  r:\n    - '#/old'\nb.yaml:\n  r:\n    - '#/kept'\n"
    const { text } = await ignoreFileText(FILE, previous, [
      { document: "/repo/a.yaml", problems: [problem("r", "/repo/b.yaml", ["new"]), problem("s", "/repo/a.yaml", [])] },
    ])
    expect(text.split("\n").slice(2).join("\n")).toBe(
      "b.yaml:\n  r:\n    - '#/kept'\n    - '#/new'\na.yaml:\n  s:\n    - '#/'\n",
    )
  })

  it("reads back what it writes", async () => {
    const paths = [["paths", "/a: b #c", "get"], ["x", "it's", "~0", ""], ["-", "true", "a\tb"], []]
    const { text } = await ignoreFileText(FILE, undefined, [
      { document: "/repo/a.yaml", problems: paths.map((path) => problem("r: x", "/repo/d i r/#a.yaml", path)) },
    ])
    const file = await read(text)
    expect(file?.notes).toEqual([])
    expect(file?.entries.map((entry) => [entry.source, entry.rule, entry.suppression.path])).toEqual(
      paths.map((path) => ["/repo/d i r/#a.yaml", "r: x", path]),
    )
  })

  it("writes an empty map when nothing is left", async () => {
    const { text, problems } = await ignoreFileText(FILE, "a.yaml:\n  r: ['#/']\n", [
      { document: "/repo/a.yaml", problems: [] },
    ])
    expect(problems).toBe(0)
    expect(text.endsWith("for more information.\n{}\n")).toBe(true)
  })
})
