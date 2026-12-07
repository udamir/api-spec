import { describe, expect, it } from "vite-plus/test"
import { findImports } from "../../../src/compat/hook/imports.ts"
import { blankNonCode, orEmpty } from "../../../src/compat/hook/lexer.ts"
import { lowerNamespaces } from "../../../src/compat/hook/namespaces.ts"
import { lowerParameterProperties } from "../../../src/compat/hook/parameter-properties.ts"
import {
  FACADE_SPECIFIERS,
  hasModuleSyntax,
  rewriteModule,
  stripTypes,
  transformSource,
} from "../../../src/compat/hook/transform.ts"

describe("blankNonCode", () => {
  it("blanks comments and strings, keeps regular expressions, templates and line breaks", () => {
    const code = "a = 'x\"y' // c\nb = \"q\" /* d\ne */ c = /'[/]'/g; t = `s` ; d = x / y / z; e = return /re/"
    const blanked = blankNonCode(code)
    expect(blanked).toHaveLength(code.length)
    expect(blanked).toBe("a = '   '     \nb = \" \"     \n     c = /'[/]'/g; t = `s` ; d = x / y / z; e = return /re/")
    expect(blankNonCode("x = 'unterminated\ny = 1")).toBe("x = '            \ny = 1")
    expect(blankNonCode("/* open")).toBe("       ")
    expect(blankNonCode("// end")).toBe("      ")
    expect(blankNonCode("x = /unclosed\n")).toBe("x = /unclosed\n")
    expect(blankNonCode("a\\'b")).toBe("a\\'b")
    expect(blankNonCode("s = 'a\\'b' + /a\\/b/i")).toBe("s = '    ' + /a\\/b/i")
    expect(orEmpty(undefined)).toBe("")
  })
})

const imports = (code: string) => findImports(code, blankNonCode(code))

describe("findImports", () => {
  it("reads every import form", () => {
    const code = [
      'import a from "a"',
      "import * as b from 'b'",
      'import { c, d as e } from "c";',
      'import f, { g } from "g" with { type: "json" }',
      'import h, * as i from "h"',
      'import "side"',
      'import("dynamic")',
      "import.meta.url",
      'import !bad from "x"',
      'import x from "unterminated',
      "import foo;",
    ].join("\n")
    expect(imports(code).map((d) => [d.specifier, d.defaultBinding, d.namespace, d.named, d.attributes])).toEqual([
      ["a", "a", undefined, undefined, ""],
      ["b", undefined, "b", undefined, ""],
      [
        "c",
        undefined,
        undefined,
        [
          { imported: "c", local: "c" },
          { imported: "d", local: "e" },
        ],
        "",
      ],
      ["g", "f", undefined, [{ imported: "g", local: "g" }], 'with { type: "json" }'],
      ["h", "h", "i", undefined, ""],
      ["side", undefined, undefined, undefined, ""],
    ])
  })
})

describe("rewriteModule", () => {
  const facades = FACADE_SPECIFIERS

  it("drops imports used only as types, reads npm packages' CommonJS exports, adds JSON attributes", () => {
    const code = [
      'import { createRulesetFunction, IFunctionResult } from "@stoplight/spectral-core"',
      'import { isEmpty, get as read } from "lodash"',
      'import * as path from "node:path"',
      'import def, { named } from "pkg"',
      'import unused from "pkg2"',
      'import data from "./data.json"',
      'import { local, Type } from "./local.ts"',
      'import "side-effect"',
      "export default [createRulesetFunction, isEmpty, read, path, def, named, data, local, __dirname, __filename, require('x')]",
    ].join("\n")
    const out = rewriteModule(code, { facades, elide: true })
    expect(out).toContain('import { createRulesetFunction } from "@stoplight/spectral-core";')
    expect(out).toContain(
      'import * as __fastLintNs1 from "lodash"; const isEmpty = __fastLintPick(__fastLintNs1, "isEmpty"); const read = __fastLintPick(__fastLintNs1, "get");',
    )
    expect(out).toContain('import * as path from "node:path";')
    expect(out).toContain(
      'import def, * as __fastLintNs0 from "pkg"; const named = __fastLintPick(__fastLintNs0, "named");',
    )
    expect(out).not.toContain("pkg2")
    expect(out).toContain('import data from "./data.json" with { type: "json" };')
    expect(out).toContain('import { local } from "./local.ts";')
    expect(out).toContain('import "side-effect";')
    expect(out).toContain("const __dirname = import.meta.dirname;")
    expect(out).toContain("const __filename = import.meta.filename;")
    expect(out).toContain("const require = __fastLintRequire(import.meta.url);")
    expect(out.split("\n")).toHaveLength(code.split("\n").length)
  })

  it("keeps every binding without elision and leaves a declared require alone", () => {
    const code = 'import { a } from "./a.js"\nimport * as ns from "pkg"\nconst require = 1\nrequire(2)'
    const out = rewriteModule(code, { facades, elide: false })
    expect(out).toContain('import { a } from "./a.js";')
    expect(out).toContain('import * as ns from "pkg";')
    expect(out).not.toContain("__fastLintRequire")
  })

  it("renames named bindings it keeps", () => {
    expect(rewriteModule('import { a as b } from "./x.js"\nb()', { facades, elide: true })).toContain(
      'import { a as b } from "./x.js";',
    )
  })
})

describe("TypeScript lowering", () => {
  it("turns parameter properties into assignments, after super()", () => {
    const source = [
      "class A extends B {",
      "  constructor(private a: Map<string, number>, public readonly b = () => 1, c: string) {",
      "    super(a);",
      "    this.c = c",
      "  }",
      "}",
      "class C { constructor(private x?: number) {} }",
      "class D { constructor(plain: number) {} }",
      "class E { constructor(private y: number) { super ( ) } }",
    ].join("\n")
    const lowered = lowerParameterProperties(source)
    expect(lowered).toContain("super(a);; this.a = a; this.b = b;")
    expect(lowered).toContain("{; this.x = x;}")
    expect(lowered).toContain("super ( ); this.y = y;")
    expect(lowered).not.toMatch(/private|public|readonly/)
    expect(lowerParameterProperties("constructor(private x")).toBe("constructor(private x")
    expect(stripTypes(lowered)).toContain("constructor(")
  })

  it("lowers value namespaces as TypeScript emits them", () => {
    const source = [
      "export namespace W {",
      "  export type T = { a: number }",
      "  export interface I { b: string }",
      "  export const c = 1",
      "  export function f(x: T) { return x }",
      "  export async function g() {}",
      "  export class K {}",
      "  const hidden = 2",
      "}",
      "namespace Local { export let v = 1 }",
      "namespace Open {",
    ].join("\n")
    const lowered = lowerNamespaces(source)
    expect(lowered).toContain("export var W; (function (W) {")
    expect(lowered).toContain("; W.c = c; W.f = f; W.g = g; W.K = K; })(W || (W = {}));")
    expect(lowered).toContain("var Local; (function (Local) {")
    expect(lowered).toContain("namespace Open {")
    expect(stripTypes(lowerNamespaces(source.split("\n").slice(0, 10).join("\n")))).toContain("W.f = f")
  })
})

describe("transformSource", () => {
  it("strips TypeScript and picks the module format", () => {
    expect(transformSource('import type { A } from "a"\nexport const x: number = 1', "/r/a.ts")).toEqual({
      format: "module",
      source: expect.stringContaining("export const x         = 1"),
    })
    expect(transformSource("const x: number = 1\nmodule.exports = x", "/r/a.ts").format).toBe("commonjs")
    expect(transformSource("const x = 1", "/r/a.mts").format).toBe("module")
    expect(transformSource("export const x = 1", "/r/a.cts").format).toBe("commonjs")
    expect(transformSource("export const x = 1", "/r/a.cjs").format).toBe("commonjs")
    expect(transformSource("module.exports = 1", "/r/a.js")).toEqual({
      format: "commonjs",
      source: "module.exports = 1",
    })
    expect(
      transformSource("class A { constructor(private a: number) {} }\nnamespace N { export const n = 1 }", "/r/b.ts")
        .source,
    ).toContain("this.a = a")
    expect(hasModuleSyntax("x\nexport default 1")).toBe(true)
  })

  it("throws for TypeScript type stripping cannot handle", () => {
    expect(() => transformSource("enum E { A }", "/r/e.ts")).toThrow()
  })
})
