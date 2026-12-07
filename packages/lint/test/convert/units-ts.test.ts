// Units of the TypeScript output: identifiers, import specifiers and imports, path trees as source, literals, and
// where functions come from.

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { coreFunctions } from "../../src/rules/functions.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { emitModule, identifierOf, specifierOf } from "../../src/convert/emit-ts.ts"
import { indexScopeModules, isAsyncFunction, provenanceOf, type Provenance } from "../../src/convert/provenance.ts"
import { givenTree, mergeSourceTrees, treeText, type SourceTree } from "../../src/convert/ts-tree.ts"
import { literal } from "../../src/convert/typescript.ts"

const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-ts-units-")))
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe("identifierOf", () => {
  it("camel-cases names, avoids reserved words, leading digits and names another rule's declarations take", () => {
    const taken = new Set<string>()
    expect(identifierOf("operation-ids-camel", taken)).toBe("operationIdsCamel")
    expect(identifierOf("default", taken)).toBe("ruleDefault")
    expect(identifierOf("4xx", taken)).toBe("rule4xx")
    expect(identifierOf("---", taken)).toBe("rule")
    expect(identifierOf("operation-ids", taken)).toBe("operationIds")
    // `operationIdsInfo` is a declaration of `operation-ids`
    expect(identifierOf("operation-ids-info", taken)).toBe("operationIdsInfo2")
    expect(identifierOf("operation-ids", taken)).toBe("operationIds2")
  })
})

describe("specifierOf", () => {
  it("is relative to the module, with a leading ./ and forward slashes", () => {
    expect(specifierOf("/w/aspec-lint.rules.ts", "/w/functions/x.js")).toBe("./functions/x.js")
    expect(specifierOf("/w/aspec-lint.rules.ts", "/f.js")).toBe("../f.js")
  })
})

describe("emitModule", () => {
  it("imports each module once, names members that are not identifiers, and writes the helpers it uses", () => {
    const text = emitModule("/w/m.ts", "x.yaml", [
      {
        name: "a",
        source: (expression, id) => {
          const functions: Provenance[] = [
            { kind: "named", file: "/w/a.mjs", name: "x-y" },
            { kind: "commonjs", file: "/w/b.js", member: "z-1" },
            { kind: "named", file: "/w/a.mjs", name: "x-y" },
            { kind: "core", name: "truthy" },
          ]
          return `const ${id} = [${functions.map(expression).join(", ")}]`
        },
      },
    ])
    expect(text).toContain('import { "x-y" as __fn0 } from "./a.mjs"\nimport __fnModule1 from "./b.js"\n')
    expect(text).toContain('const a = [__fn0, __fnModule1["z-1"], __fn0, ]')
    expect(text).not.toContain("@api-spec/lint/compat")
  })
})

const leaf = (id: string, many = false): SourceTree => ({ visits: [{ id, many }], children: new Map() })
const node = (children: Record<string, SourceTree>): SourceTree => ({
  visits: [],
  children: new Map(Object.entries(children)),
})

describe("path trees as source", () => {
  it("merges a key's child with the wildcard of every other tree; `/**` stays apart", () => {
    const merged = mergeSourceTrees([node({ "/get": leaf("a") }), node({ "/*": leaf("b", true), "/**": leaf("c") })])
    expect(treeText(merged)).toBe(
      '{\n  "/get": {\n    visit: (node, ctx) => {\n      for (const visit of [a, ...b]) visit(node, ctx)\n    },\n  },\n  "/*": {\n    visit: (node, ctx) => {\n      for (const visit of b) visit(node, ctx)\n    },\n  },\n  "/**": { visit: c },\n}',
    )
    expect(treeText(node({}))).toBe("{}")
  })

  it("writes a union's names as keys and a deep step under `/**` too", () => {
    const tree = givenTree(
      {
        steps: [
          { kind: "union", deep: false, names: ["a/b", "c"] },
          { kind: "member", deep: true, name: "d", exact: false },
        ],
        key: false,
        filter: undefined,
      },
      { id: "v", many: false },
    )
    expect(treeText(tree)).toBe(
      '{\n  "/a~1b": { "/d": { visit: v }, "/**": { "/d": { visit: v } } },\n  "/c": { "/d": { visit: v }, "/**": { "/d": { visit: v } } },\n}',
    )
  })
})

describe("literal", () => {
  it("writes JSON values and regular expressions, and refuses anything else", () => {
    expect(literal({ a: [1, "b", null, false], "c-d": {}, e: /x/g })).toBe(
      '{ a: [1, "b", null, false], "c-d": {}, e: new RegExp("x", "g") }',
    )
    expect(() => literal(new Map())).toThrow("no source form (object)")
    expect(() => literal(Number.NaN)).toThrow("a number JSON cannot write")
  })
})

describe("provenanceOf", () => {
  it("finds core functions, CommonJS exports and members, and ES module exports among the loaded modules", () => {
    const require = createRequire(import.meta.url)
    writeFileSync(join(dir, "fn.cjs"), "module.exports = function own() { return [] }\n")
    writeFileSync(
      join(dir, "members.cjs"),
      "exports.a = () => []\nObject.defineProperty(exports, 'bad', { enumerable: true, get() { throw new Error('no') } })\nexports.b = () => []\n",
    )
    writeFileSync(join(dir, "esm.mjs"), "export const c = () => []\n")
    const fn: unknown = require(join(dir, "fn.cjs"))
    const members = require(join(dir, "members.cjs")) as { b: unknown }
    const esm = require(join(dir, "esm.mjs")) as { c: unknown }
    expect(provenanceOf(coreFunctions["truthy"])).toEqual({ kind: "core", name: "truthy" })
    expect(provenanceOf(fn)).toEqual({ kind: "commonjs", file: join(dir, "fn.cjs"), member: undefined })
    expect(provenanceOf(members.b)).toEqual({ kind: "commonjs", file: join(dir, "members.cjs"), member: "b" })
    expect(provenanceOf(esm.c)).toEqual({ kind: "named", file: join(dir, "esm.mjs"), name: "c" })
    expect(provenanceOf(() => [])).toBeUndefined()
    expect(isAsyncFunction(async () => [])).toBe(true)
    expect(isAsyncFunction(fn)).toBe(false)
    expect(isAsyncFunction("x")).toBe(false)
  })

  it("finds exports of the ES modules the module hook loaded, each read once", async () => {
    const key = Symbol.for("@api-spec/lint-compat.scope-modules")
    const before: unknown = Reflect.get(globalThis, key)
    writeFileSync(join(dir, "hooked.mjs"), "export const h = () => []\n")
    const url = pathToFileURL(join(dir, "hooked.mjs")).href
    const { h } = (await import(url)) as { h: unknown }
    try {
      Reflect.deleteProperty(globalThis, key)
      await indexScopeModules()
      expect(provenanceOf(h)).toBeUndefined()
      Reflect.set(globalThis, key, new Set([url, 1, pathToFileURL(join(dir, "missing.mjs")).href]))
      await indexScopeModules()
      await indexScopeModules()
      expect(provenanceOf(h)).toEqual({ kind: "named", file: join(dir, "hooked.mjs"), name: "h" })
    } finally {
      Reflect.set(globalThis, key, before)
    }
  })
})
