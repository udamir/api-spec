/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import { createRequire } from "node:module"
import type { Rule, Ruleset, SpectralRule } from "../../src/core/index.ts"
import { coreFunctions } from "../../src/rules/functions.ts"
import { arazzo1_0, oas2, oas3 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import {
  DEFAULT_PARSER_OPTIONS,
  Document,
  Formats,
  getDiagnosticSeverity,
  Ruleset as CompatRuleset,
  RULESET_DEFINITION,
  RulesetValidationError,
  Spectral,
} from "../../src/compat/core.ts"
import { spectralModules } from "../../src/compat/modules.ts"
import { Json, parseJson, parseYaml, Yaml } from "../../src/compat/parsers.ts"
import { spectralRulesets, toDefinition } from "../../src/compat/rulesets.ts"
import * as runtime from "../../src/compat/runtime.ts"

const require = createRequire(import.meta.url)
const spectralRuntime = require("@stoplight/spectral-runtime") as Record<string, (...args: unknown[]) => unknown>
const spectralParsers = require("@stoplight/spectral-parsers") as Record<
  string,
  {
    parse(text: string): { data: unknown; diagnostics: unknown[] }
    getLocationForJsonPath(result: unknown, path: unknown[], closest?: boolean): unknown
  }
>

describe("@stoplight/spectral-core facade", () => {
  it("has spectral-core's helpers", () => {
    const error = new RulesetValidationError("invalid-severity", "bad", ["rules", "a"])
    expect([error.code, error.message, error.path, error.name]).toEqual([
      "invalid-severity",
      "bad",
      ["rules", "a"],
      "RulesetValidationError",
    ])
    expect([getDiagnosticSeverity("hint"), getDiagnosticSeverity(2), getDiagnosticSeverity("off")]).toEqual([3, 2, -1])
    expect(DEFAULT_PARSER_OPTIONS).toEqual({ incompatibleValues: 0, duplicateKeys: 0 })
    expect(JSON.stringify(new Formats([oas2, Object.assign(() => true, { displayName: undefined })]))).toBe(
      '["OpenAPI 2.0 (Swagger)",""]',
    )
  })

  it("keeps a Ruleset's definition for the loader", () => {
    const definition = { rules: {} }
    const ruleset = new CompatRuleset(definition, { source: "/r.js" })
    expect([ruleset.definition, ruleset[RULESET_DEFINITION], ruleset.source]).toEqual([definition, definition, "/r.js"])
    expect(new CompatRuleset(definition).source).toBeNull()
  })

  it("parses a Document and locates its paths", () => {
    const document = new Document("a:\n  b: 1\n", Yaml, "/doc.yaml")
    expect([document.data, document.diagnostics, document.source]).toEqual([{ a: { b: 1 } }, [], "/doc.yaml"])
    expect(document.getRangeForJsonPath(["a", "b"])).toEqual({
      start: { line: 1, character: 5 },
      end: { line: 1, character: 6 },
    })
    const target = {}
    expect(document.trapAccess(target)).toBe(target)
    expect(new Document("{}").source).toBeNull()
  })

  it("points Spectral#run to fast-lint's API", async () => {
    const spectral = new Spectral()
    spectral.setRuleset({ rules: {} })
    expect(spectral.ruleset).toEqual({ rules: {} })
    await expect(spectral.run({})).rejects.toThrow("Spectral#run is not provided by @api-spec/lint/compat")
  })
})

describe("@stoplight/spectral-parsers facade (differential)", () => {
  it.each([
    ["Yaml", "a: 1\na: 2\n"],
    ["Yaml", '{"a": [1, {"b": null}]}'],
    ["Json", '{"a": [1, {"b": null}]}'],
    ["Json", '{"a": 1, "a": 2}'],
  ] as const)("%s %j", (parser, text) => {
    const pairs = {
      Yaml: [Yaml, spectralParsers["Yaml"], parseYaml],
      Json: [Json, spectralParsers["Json"], parseJson],
    } as const
    for (const [ours, theirs, parse] of [pairs[parser]]) {
      const result = ours.parse(text)
      const expected = theirs?.parse(text)
      expect(result.data).toEqual(expected?.data)
      expect(parse(text).data).toEqual(expected?.data)
      expect(ours.getLocationForJsonPath(result, ["a"], true)?.range).toEqual(
        (theirs?.getLocationForJsonPath(expected, ["a"], true) as { range?: unknown } | undefined)?.range,
      )
    }
    expect(Json.getLocationForJsonPath({ data: 1, diagnostics: [] }, [])).toBeUndefined()
  })
})

describe("@stoplight/spectral-runtime facade (differential)", () => {
  it.each([
    ["printError", [new Error("x")]],
    ["printError", ["x"]],
    ["printPath", [["a", "b~1c", 0], "dot"]],
    ["printPath", [["a", "b~1c", 0], "pointer"]],
    ["printPath", [[], "pointer"]],
    ["printPath", [["a b", "{x}", 1], "escapedPointer"]],
    ["printPath", [["a"], "other"]],
    ["decodeSegmentFragment", ["a~1b"]],
    ["decodeSegmentFragment", [1]],
    ["startsWithProtocol", ["https://x"]],
    ["isAbsoluteRef", ["/a"]],
    ["isAbsoluteRef", ["a"]],
    ["getEndRef", [{ a: "b", b: "c" }, "a"]],
    ["safePointerToPath", ["file.yaml#/a/b"]],
    ["safePointerToPath", ["file.yaml"]],
    ["getClosestJsonPath", [{ a: { b: 1 } }, ["a", "c"]]],
    ["getClosestJsonPath", [1, ["a"]]],
    ["printValue", [{ a: 1 }]],
  ] as const)("%s %j", (name, args) => {
    const ours = Reflect.get(runtime.spectralRuntime, name) as (...a: unknown[]) => unknown
    expect(ours(...args)).toEqual(spectralRuntime[name]?.(...args))
  })

  it.each([
    [{ a: { b: { $ref: "#/x" } } }, ["a", "b"]],
    [{ a: { $ref: "#/x" } }, ["a", "b"]],
    [{ a: { b: 1 } }, ["a", "b"]],
  ] as const)("traverseObjUntilRef %j", (object, path) => {
    expect(runtime.traverseObjUntilRef(object, [...path])).toEqual(
      spectralRuntime["traverseObjUntilRef"]?.(object, [...path]),
    )
  })

  it("throws where traverseObjUntilRef throws", () => {
    expect(() => runtime.traverseObjUntilRef({ a: 1 }, ["a", "b"])).toThrow("Segment is not a part of the object")
    expect(() => runtime.traverseObjUntilRef({ a: {} }, ["a", "b"])).toThrow("Segment is not a part of the object")
  })

  it("stops getEndRef on a cycle, reads local files, refuses the network", async () => {
    expect(runtime.getEndRef({ a: "b", b: "a" }, "a")).toBe("a")
    expect(await runtime.readParsable(new URL(import.meta.url).pathname)).toContain("spectral-runtime facade")
    expect(await runtime.readFile(new URL(import.meta.url).pathname, "utf8")).toContain("spectral-runtime facade")
    await expect(runtime.fetch("https://example.com")).rejects.toThrow("Network access is disabled")
    expect(runtime.DEFAULT_REQUEST_OPTIONS).toEqual({})
  })
})

const ir = (rules: Rule[]): Ruleset => ({
  rules: Object.fromEntries(rules.map((rule) => [rule.name, rule])),
  formats: [oas2, oas3],
  parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
  locationOverrides: [],
})

const spectralRule = (name: string, extra: Partial<SpectralRule> = {}): SpectralRule => ({
  type: "spectral",
  name,
  description: "d",
  message: null,
  severity: 0,
  recommended: false,
  formats: null,
  documentationUrl: null,
  given: [
    { formats: null, expressions: ["$.a"] },
    { formats: [oas2], expressions: ["$.b"] },
  ],
  then: [
    {
      field: "f",
      function: coreFunctions["truthy"] ?? (() => undefined),
      functionName: "truthy",
      functionOptions: null,
    },
    { function: coreFunctions["falsy"] ?? (() => undefined), functionName: "falsy" },
  ],
  resolved: false,
  ...extra,
})

describe("@stoplight/spectral-rulesets facade", () => {
  it("writes compiled rules as Spectral definitions, each format-scoped target as a scoped alias", () => {
    const native = {
      ...spectralRule("native"),
      type: "native",
      on: [],
      needs: "raw",
      options: {},
      families: null,
    } as Rule
    const definition = toDefinition(
      ir([spectralRule("one", { message: "m", formats: [oas3], documentationUrl: "u" }), native]),
    )
    expect(definition).toEqual({
      formats: [oas2, oas3],
      aliases: { FastLintTarget0: { targets: [{ formats: [oas2], given: ["$.b"] }] } },
      rules: {
        one: {
          description: "d",
          message: "m",
          documentationUrl: "u",
          severity: 0,
          recommended: false,
          formats: [oas3],
          resolved: false,
          given: ["$.a", "#FastLintTarget0"],
          then: [
            { field: "f", function: coreFunctions["truthy"], functionOptions: null },
            { function: coreFunctions["falsy"] },
          ],
        },
      },
    })
    expect(
      toDefinition(ir([spectralRule("plain", { given: [{ formats: null, expressions: ["$"] }] })])),
    ).not.toHaveProperty("aliases")
  })

  it("builds oas, asyncapi and arazzo from the built-in rulesets once", () => {
    const oas: unknown = Reflect.get(spectralRulesets, "oas")
    expect(oas).toHaveProperty("rules")
    expect(Reflect.get(spectralRulesets, "oas")).toBe(oas)
    expect(Object.keys(spectralRulesets)).toEqual(["oas", "asyncapi", "arazzo"])
    const arazzo = Reflect.get(spectralRulesets, "arazzo") as { formats: unknown[]; rules: Record<string, unknown> }
    expect(arazzo.formats).toEqual([arazzo1_0])
    expect(Object.keys(arazzo.rules)).toHaveLength(22)
    expect(arazzo.rules["arazzo-workflow-stepId-unique"]).toMatchObject({
      severity: 0,
      given: ["$.workflows[*]"],
      then: [{ function: expect.objectContaining({ name: "arazzoStepIdUniqueness" }) }],
    })
    expect(Object.keys(spectralModules)).toContain("@stoplight/types")
  })
})
