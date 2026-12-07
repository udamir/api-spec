/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
// Units of the converter: the YAML emitter, the mutations, the verifier's comparison and tallies, and the conversions
// of several vendor files, ESLint presets, Redocly plugins and JavaScript rulesets.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import type { Result } from "../../src/linter/types.ts"
import {
  convert,
  convertAndVerify,
  emitConfig,
  mutationsOf,
  resultKey,
  unmatched,
  unproven,
  verify,
} from "../../src/convert/index.ts"
import type { ConvertResult, RuleConversion, Verification } from "../../src/convert/types.ts"
import { apisDocuments } from "../../src/convert/corpus.ts"
import { emitBlock, scalar } from "../../src/convert/emit.ts"

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-convert-units-")))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

const API = "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\n"

describe("emit", () => {
  it("writes scalars plain when they read back alike, else quoted", () => {
    expect(["a/b", "true", "1.5", "x ", "a: b", "*x"].map(scalar)).toEqual([
      "a/b",
      '"true"',
      '"1.5"',
      '"x "',
      '"a: b"',
      '"*x"',
    ])
  })

  it("writes short values in flow style and long ones in block style, lists of maps too", () => {
    const long = "x".repeat(60)
    const lines = emitBlock({
      a: { b: [1, null, true], c: {} },
      list: [{ name: long, other: long }, "short", []],
      d: [],
    })
    expect(lines).toEqual([
      "a: { b: [1, null, true], c: {} }",
      "list:",
      "  -",
      `    name: ${long}`,
      `    other: ${long}`,
      "  - short",
      "  - []",
      "d: []",
    ])
    expect(emitConfig({ a: 1 }, ["header"])).toBe("# header\na: 1\n")
  })
})

describe("mutations", () => {
  it("removes, empties and replaces a field at the first places of a pattern; never the root", () => {
    const data = { list: [{ a: 1 }, { a: 2 }, { a: 3 }], text: "x" }
    const mutations = mutationsOf(data, "doc.yaml", [
      { code: "r", patterns: ["/list/*"], fields: ["a", undefined, "@key", "$.a"] },
      { code: "root", patterns: ["/"], fields: [undefined] },
      { code: "deep", patterns: ["/text"], fields: ["below.x"] },
    ])
    expect(mutations.map((m) => m.name)).toEqual([
      "r: remove #/list/0/a",
      "r: empty #/list/0/a",
      "r: odd #/list/0/a",
      "r: remove #/list/0",
      "r: empty #/list/0",
      "r: odd #/list/0",
      "r: remove #/list/1/a",
      "r: empty #/list/1/a",
      "r: odd #/list/1/a",
      "r: remove #/list/1",
      "r: empty #/list/1",
      "r: odd #/list/1",
      "deep: remove #/text/below/x",
      "deep: empty #/text/below/x",
      "deep: odd #/text/below/x",
    ])
    expect(JSON.parse(mutations[3]?.text ?? "")).toEqual({ list: [{ a: 2 }, { a: 3 }], text: "x" })
    expect(JSON.parse(mutations[1]?.text ?? "")).toEqual({
      list: [{ a: "" }, { a: 2 }, { a: 3 }],
      text: "x",
    })
    // a field below a value that is not an object leaves the document as it is
    expect(JSON.parse(mutations[12]?.text ?? "")).toEqual(data)
  })
})

const result = (code: string, extra: Partial<Result> = {}): Result => ({
  code,
  message: "m",
  path: [],
  severity: 1,
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
  pointer: "",
  ...extra,
})

describe("verify", () => {
  it("compares results as multisets by file, code, severity, path, message, range, related and from", () => {
    const a = result("a")
    expect(resultKey(a)).toBe(resultKey(result("a")))
    expect(resultKey(a)).not.toBe(resultKey(result("a", { source: "x" })))
    expect(unmatched([a, a, result("b")], [a])).toEqual([a, result("b")])
  })

  it("tallies results, differences and mutations that fired per rule", async () => {
    const cwd = tree({
      "one.yaml":
        "rules:\n  r:\n    given: $.info\n    then: { field: title, function: truthy }\n    formats: [oas3]\n",
      "two.yaml":
        "rules:\n  r:\n    given: $.info\n    then: { field: version, function: truthy }\n    formats: [oas3]\n",
      "api.yaml": API,
      "schema.graphql": "type Query { a: Int }\n",
    })
    const verification = await verify(
      { ruleset: join(cwd, "one.yaml"), ignoreFiles: [] },
      { ruleset: join(cwd, "two.yaml") },
      {
        documents: ["api.yaml", "schema.graphql"],
        cwd,
        targets: [{ code: "r", patterns: ["/info"], fields: ["title", "version"] }],
        codes: ["r", "s"],
      },
    )
    expect(verification.documents).toBe(2)
    expect(verification.mutations).toBe(6)
    const r = verification.rules.get("r")
    expect(r).toMatchObject({ documents: 2, mutations: 6, fired: 2 })
    expect(r?.differences.map((d) => `${d.side} ${d.mutation ?? "document"}`)).toEqual([
      "original r: remove #/info/title",
      "original r: empty #/info/title",
      "converted r: remove #/info/version",
      "converted r: empty #/info/version",
    ])
    expect(verification.rules.get("s")).toMatchObject({ documents: 2, results: 0 })
    const plain = await verify(
      { ruleset: join(cwd, "one.yaml") },
      { ruleset: join(cwd, "one.yaml") },
      {
        documents: [join(cwd, "api.yaml")],
      },
    )
    expect(plain).toMatchObject({ mutations: 0, differences: [] })
    const none = await verify(
      { ruleset: join(cwd, "one.yaml") },
      { ruleset: join(cwd, "one.yaml") },
      {
        documents: ["api.yaml"],
        cwd,
        targets: [{ code: "r", patterns: ["/info"], fields: ["title"] }],
        mutations: false,
      },
    )
    expect(none.mutations).toBe(0)
  })
})

const rc = (override: object): string => JSON.stringify({ overrides: [{ files: ["*.graphql"], ...override }] })

describe("conversions", () => {
  it("verifies several vendor files merged, with ignore files, and goes back on unattributed differences", async () => {
    const cwd = tree({
      ".spectral.yaml": "rules:\n  any:\n    given: $.info\n    then: { field: title, function: truthy }\n",
      "redocly.yaml": "rules:\n  info-contact: error\n",
      "api.yaml": API,
      "plain.yaml": "a: 1\n",
    })
    const run = await convertAndVerify({
      cwd,
      files: [".spectral.yaml", "redocly.yaml"],
      documents: ["api.yaml", "plain.yaml"],
      acceptApproximate: true,
      ignoreFiles: [],
    })
    expect(run.sources.map((source) => source.dialect)).toEqual(["spectral", "redocly"])
    expect(run.rules.find((rule) => rule.rule === "any")).toMatchObject({
      route: "fallback",
      fidelity: "not convertible",
    })
    expect(run.verification?.differences).toEqual([])
  })

  it("converts without documents or a working directory, and with --native catalog settings", async () => {
    const cwd = tree({
      ".spectral.yaml": "extends: [[spectral:oas, off]]\nrules:\n  info-contact: error\n  operation-tags: error\n",
    })
    // no documents and no apis: verified on the built-in samples (removed afterwards)
    const plain = await convertAndVerify({ file: join(cwd, ".spectral.yaml") })
    expect(plain.verification).toMatchObject({ corpus: "samples", documents: 6, differences: [] })
    const native = await convert({ cwd, native: true })
    expect(native.rules.map((rule) => rule.fidelity)).toEqual(["approximate", "approximate"])
    expect(native.text).toMatch(/rules:/)
  })

  it("keeps rules of a JavaScript ruleset's functions and Redocly plugin assertions", async () => {
    const cwd = tree({
      "ruleset.mjs":
        "const anonymous = (() => () => [])()\nexport default { rules: { js: { given: '$.info', then: { function: anonymous } }, named: { given: '$.info', then: { function: function mine() { return [] } } } } }\n",
      "plugin.mjs": "export default () => ({ id: 'mine', assertions: { check: () => [] } })\n",
      "redocly.yaml":
        "plugins: [./plugin.mjs]\nrules:\n  rule/plugin:\n    subject: { type: Info }\n    assertions: { mine/check: true }\n",
    })
    const regexps = tree({
      "ruleset.mjs":
        "import { pattern } from '@stoplight/spectral-functions'\nimport { oas3 } from '@stoplight/spectral-formats'\nexport default { rules: { re: { given: '$.info', formats: [oas3], then: { field: 'title', function: pattern, functionOptions: { match: /^a/i } } } } }\n",
    })
    const converted = await convert({ cwd: regexps, file: "ruleset.mjs" })
    expect(JSON.stringify(converted.definitions)).toContain('"pattern":"/^a/i"')
    const js = await convert({ cwd, file: "ruleset.mjs" })
    expect(js.rules.map((rule) => rule.reason)).toEqual([
      "the custom function (anonymous) is hosted only by TypeScript output",
      "the custom function mine is hosted only by TypeScript output",
    ])
    const redocly = await convert({ cwd, file: "redocly.yaml" })
    expect(redocly.rules.find((rule) => rule.rule === "rule/plugin")?.reason).toBe(
      "it calls plugin assertion functions, which stay with their plugins",
    )
  })

  it("verifies without documents on the configuration's apis, else on the samples", async () => {
    const rule =
      "rules:\n  rule/title:\n    subject: { type: Info, property: title }\n    assertions: { pattern: ^A }\n"
    const cwd = tree({
      "redocly.yaml": `apis:\n  main: { root: api.yaml }\n  gone: { root: missing.yaml }\n  other: {}\n${rule}`,
      "api.yaml": "openapi: 3.1.0\ninfo: { title: B, version: '1' }\npaths: {}\n",
    })
    const apis = await convertAndVerify({ cwd, file: "redocly.yaml" })
    expect(apis.verification).toMatchObject({ corpus: "apis", documents: 1, differences: [] })
    expect(apis.verification?.original).toBeGreaterThan(0)
    const samples = await convertAndVerify({ cwd: tree({ "redocly.yaml": rule }), file: "redocly.yaml" })
    expect(samples.verification).toMatchObject({ corpus: "samples", documents: 6, differences: [] })
    expect(await apisDocuments({ sources: [{ file: join(cwd, "absent.yaml"), dialect: "redocly" }] } as never)).toEqual(
      [],
    )
  })

  it("converts ESLint configurations with presets only, or settings only", async () => {
    const presets = await convert({
      cwd: tree({
        ".eslintrc.json": rc({ extends: ["plugin:@graphql-eslint/schema-recommended"] }),
      }),
      file: ".eslintrc.json",
    })
    expect(presets.rules.map((rule) => rule.fidelity)).toEqual(["exact with options"])
    const settings = await convert({
      cwd: tree({
        ".eslintrc.json": rc({ rules: { "@graphql-eslint/require-description": "error" } }),
      }),
      file: ".eslintrc.json",
    })
    expect(settings.rules.map((rule) => rule.rule)).toEqual(["@graphql-eslint/require-description"])
  })
})

const row = (rule: string, fidelity: RuleConversion["fidelity"]): RuleConversion => ({
  rule,
  source: "s",
  route: "tree",
  fidelity,
  output: "aspec-lint.yaml",
})

const verified = (codes: readonly string[]): Verification => ({
  documents: 1,
  mutations: 0,
  original: 0,
  converted: 0,
  differences: codes.map((code) => ({ side: "original", result: result(code) })),
  rules: new Map(),
})

describe("rules that go back to the fallback route", () => {
  const conversion = {
    rules: [row("a", "approximate"), row("b", "approximate"), row("e", "exact")],
  } as unknown as ConvertResult

  it("keeps the rules that differ, every rule in the last round", () => {
    expect([...unproven(conversion, verified(["a", "e"])).entries()]).toEqual([
      ["a", "approximate, and the verification found differences"],
      ["e", "exact, and the verification found differences"],
    ])
    expect([...unproven(conversion, verified(["a"]), true).keys()]).toEqual(["a", "b", "e"])
  })

  it("keeps every converted rule when a difference names no converted rule", () => {
    expect([...unproven(conversion, verified(["x"])).keys()]).toEqual(["a", "b", "e"])
  })
})
