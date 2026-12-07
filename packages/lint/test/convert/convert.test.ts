/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
// `aspec lint convert` (design chapter 16 §16.7): Spectral rules to declarative tree rules, Redocly configurable rules
// to `dialect: redocly` rules, vacuum, ESLint, `aspec-lint.yaml` and `buf.yaml` configurations, and the verification
// of every conversion on documents and generated mutations.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { convert, convertAndVerify, type ConvertRun, type RuleConversion } from "../../src/convert/index.ts"

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-convert-")))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

const API = `openapi: 3.1.0
info: { title: t, version: "1" }
tags: [{ name: a }]
paths:
  /pets/:
    get:
      operationId: Pets
      tags: [a]
      responses:
        "200":
          description: ok
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Pet" }
components:
  schemas:
    Pet:
      type: object
      properties:
        id: { type: integer }
        name: { type: string, description: x }
`

const byRule = (run: { readonly rules: readonly RuleConversion[] }): Record<string, string> =>
  Object.fromEntries(
    run.rules.map((rule) => [
      rule.rule,
      `${rule.route} ${rule.fidelity}${rule.reason === undefined ? "" : `: ${rule.reason}`}`,
    ]),
  )

const rule = (given: string, then: string, extra = ""): string =>
  `    given: ${JSON.stringify(given)}\n    then: ${then}\n${extra}`

const SPECTRAL = {
  formats: "formats: [oas3]\nrules:\n",
  rules: {
    truthy: rule("$.info", "{ field: description, function: truthy }"),
    falsy: rule("$.info", "{ field: x-internal, function: falsy }"),
    defined: rule("$.info", "{ field: title, function: defined }"),
    undefined: rule("$.info", "{ field: x-a, function: undefined }"),
    pattern: rule(
      "$.paths[*][get,put]",
      '{ field: operationId, function: pattern, functionOptions: { match: "^[a-z]", notMatch: "x" } }',
    ),
    casing: rule("$.paths[*][*]", "{ field: operationId, function: casing, functionOptions: { type: camel } }"),
    casingOptions: rule(
      "$.paths[*][*]",
      "{ field: operationId, function: casing, functionOptions: { type: camel, disallowDigits: true } }",
    ),
    enumeration: rule(
      "$..properties[*]",
      "{ field: type, function: enumeration, functionOptions: { values: [string] } }",
    ),
    length: rule("$.tags", "{ function: length, functionOptions: { max: 0 } }"),
    schema: rule("$.info", "{ field: title, function: schema, functionOptions: { schema: { type: number } } }"),
    xor: rule("$.info", "{ function: xor, functionOptions: { properties: [title, summary] } }"),
    or: rule("$.info", "{ function: or, functionOptions: { properties: [contact, license] } }"),
    atKey: rule("$.paths[*]", '{ field: "@key", function: pattern, functionOptions: { match: "^/" } }'),
    jsonPathField: rule("$.info", "{ field: $.title, function: truthy }"),
    bracketField: rule("$", "{ field: tags[0].name, function: truthy }"),
    root: rule(
      "$",
      "{ field: info, function: truthy }",
      "    resolved: false\n    message: '{{error}}!'\n    description: d\n    documentationUrl: https://example.com/x\n",
    ),
    disabled: rule("$.info", "{ field: title, function: truthy }", "    severity: off\n"),
    many: rule("$.info", "[{ field: title, function: truthy }, { field: version, function: truthy }]"),
    union: rule("$..['description','summary']", "{ function: truthy }"),
    escapedName: rule("$.paths['/pets/'][*]", "{ field: operationId, function: truthy }"),
    keyPattern: rule("$.paths[*]~", '{ function: pattern, functionOptions: { match: "^/" } }'),
    keyTruthy: rule("$.paths[*]~", "{ function: truthy }"),
    mixedKeys: `    given: ["$.paths[*]~", "$.info"]\n    then: [{ function: truthy }, { function: defined }]\n`,
    filter: rule("$.paths[*][?(@.deprecated)]", "{ function: falsy }"),
    filterNot: rule("$.paths[*][?(!@.deprecated && @.tags)]", "{ field: operationId, function: truthy }"),
    filterEquals: rule("$..[?(@.type === 'string')]", "{ field: description, function: truthy }"),
    filterNotEquals: rule("$.components.schemas[?(@.type !== 'object')]", "{ function: truthy }"),
    filterKey: rule("$.paths[*][?(@property === 'get' && @.tags)]", "{ field: summary, function: truthy }"),
    notPattern: rule("$.info", '{ field: title, function: pattern, functionOptions: { notMatch: "^x" } }'),
  } as Record<string, string>,
  refused: {
    filter: rule("$.paths[*][?(@.deprecated == true)]", "{ function: falsy }"),
    filterLength: rule("$.tags[?(@.length)]", "{ function: falsy }"),
    keyField: rule("$.paths[*]~", "{ field: x, function: truthy }"),
    keyAndValue: `    given: ["$.paths[*]~", "$.paths[*]"]\n    then: { function: truthy }\n`,
    braceName: rule("$['{b}']", "{ function: truthy }"),
    braceUnion: rule("$['a{b','c']", "{ function: truthy }"),
    alphabetical: rule("$", "{ field: tags, function: alphabetical, functionOptions: { keyedBy: name } }"),
    schemaDialect: rule(
      "$.info",
      "{ field: title, function: schema, functionOptions: { schema: {}, dialect: draft7 } }",
    ),
    plus: rule("$..[?(@property === 'x')]^", "{ function: truthy }"),
    invalid: rule("$.a[?(@.x ===)]", "{ function: truthy }"),
    noThen: "    given: $.info\n    then: []\n",
    oas2: rule("#A", "{ function: truthy }", "    formats: [oas2, oas3]\n"),
    arazzo: rule("$.info", "{ function: truthy }", "    formats: [arazzo1]\n"),
    schemaFormat: rule("$.info", "{ function: truthy }", "    formats: [json-schema]\n"),
  } as Record<string, string>,
}

const ALIAS = "aliases:\n  A:\n    targets:\n      - formats: [oas3]\n        given: [$.info]\n"

const spectralFile = (rules: Readonly<Record<string, string>>, head = SPECTRAL.formats): string =>
  `${head}${Object.entries(rules)
    .map(([name, body]) => `  ${name}:\n${body}`)
    .join("")}`

describe("Spectral rules", () => {
  it("converts certified givens with core functions to declarative path rules, verified identical", async () => {
    const cwd = tree({ ".spectral.yaml": spectralFile(SPECTRAL.rules), "api.yaml": API })
    const run = await convertAndVerify({ cwd, file: ".spectral.yaml", documents: ["api.yaml"] })
    const { disabled, ...converted } = byRule(run)
    expect(disabled).toBe("fallback not convertible: the configuration disables it")
    expect(Object.entries(converted).filter(([, text]) => !text.startsWith("tree exact"))).toEqual([])
    expect(run.text).toMatch(/import: \[\.spectral\.yaml\]/)
    expect(run.text).toMatch(/"\/paths\/\*\/\{get,put\}"/)
    expect(run.text).toMatch(/"\/paths\/~1pets~1\/\*"/)
    expect(run.definitions["root"]).toMatchObject({
      follow: "written",
      message: "{{error}}!",
      description: "d",
    })
    expect(run.verification?.differences).toEqual([])
    expect(run.verification?.mutations).toBeGreaterThan(0)
    expect(run.rules.find((r) => r.rule === "truthy")?.verified?.documents).toBe(1)
  })

  it("keeps what has no declarative form on the fallback route, with the reason", async () => {
    const cwd = tree({ ".spectral.yaml": spectralFile(SPECTRAL.refused, `${ALIAS}rules:\n`) })
    const rules = byRule(await convert({ cwd, file: ".spectral.yaml" }))
    expect(rules).toMatchObject({
      filter: "fallback not convertible: the filter @.deprecated == true has no declarative form",
      filterLength: "fallback not convertible: the filter @.length has no declarative form",
      keyField: "fallback not convertible: a key match (~) with a field has no declarative form",
      keyAndValue: "fallback not convertible: two givens at /paths/* check differently",
      braceName: 'fallback not convertible: the member name "{b}" has no pattern form',
      braceUnion: 'fallback not convertible: the member name "a{b" has no pattern form',
      alphabetical: "fallback not convertible: the function alphabetical has no assertion",
      schemaDialect: "fallback not convertible: schema options beyond the schema",
      arazzo: expect.stringMatching(/^fallback not convertible: the format Arazzo .* has no declarative name$/),
    })
    expect(rules["plus"]).toMatch(/^fallback not convertible: .*: (jsonpath-plus|parent)/)
    expect(rules["schemaFormat"]).toMatch(/fallback not convertible/)
    expect(rules["invalid"]).toMatch(/: not a valid expression$/)
    expect(rules["noThen"]).toBe("fallback not convertible: it has no then items")
    expect(rules["oas2"]).toMatch(/a scoped alias/)
  })

  it("writes rules without formats only with --accept approximate, and only when they verify", async () => {
    const files = {
      ".spectral.yaml": spectralFile({ any: rule("$.info", "{ field: title, function: truthy }") }, "rules:\n"),
      "api.yaml": API,
      "other.yaml": "a: 1\n",
    }
    const plain = await convertAndVerify({
      cwd: tree(files),
      file: ".spectral.yaml",
      documents: ["api.yaml"],
    })
    expect(byRule(plain)["any"]).toMatch(/^fallback approximate: no formats/)
    const accepted = await convertAndVerify({
      cwd: tree(files),
      file: ".spectral.yaml",
      documents: ["api.yaml"],
      acceptApproximate: true,
    })
    expect(byRule(accepted)["any"]).toMatch(/^tree approximate/)
    // on a document of no API format Spectral still runs the rule: the conversion differs and goes back
    const differing = await convertAndVerify({
      cwd: tree(files),
      file: ".spectral.yaml",
      documents: ["other.yaml"],
      acceptApproximate: true,
    })
    expect(byRule(differing)["any"]).toMatch(
      /^fallback not convertible: merged with native rules, the import gives other results \(unrecognized-format\)$/,
    )
    expect(differing.verification?.differences).toEqual([])
  })

  it("keeps rules with custom functions, scoped aliases, invalid givens and per-document settings", async () => {
    const cwd = tree({
      "functions/mine.js": "export default () => []\n",
      ".spectral.yaml": `functionsDir: functions\nfunctions: [mine]\naliases:\n  A:\n    targets:\n      - formats: [oas3]\n        given: ["$.info"]\n  B:\n    - $.info\nformats: [oas3]\noverrides:\n  - files: ["*.yaml"]\n    rules: { scoped: error }\nrules:\n${[
        ["custom", rule("$.info", "{ function: mine }")],
        ["aliased", rule("#A", "{ function: truthy }")],
        ["plain-alias", rule("#B.title", "{ function: truthy }")],
        ["scoped", rule("$.info", "{ function: truthy }")],
      ]
        .map(([name, body]) => `  ${name ?? ""}:\n${body ?? ""}`)
        .join("")}`,
    })
    const rules = byRule(await convert({ cwd, file: ".spectral.yaml" }))
    expect(rules["custom"]).toMatch(
      /^fallback not convertible: the custom function \S+ is hosted only by TypeScript output$/,
    )
    expect(rules["aliased"]).toMatch(/fallback not convertible: a scoped alias/)
    expect(rules["plain-alias"]).toBe("tree exact")
    expect(rules["scoped"]).toMatch(/set per document or API/)
  })

  it("finds the configuration in the working directory and lists the catalog rules a ruleset extends", async () => {
    const cwd = tree({
      ".spectral.yaml": "extends: [[spectral:oas, off]]\nrules:\n  info-contact: error\n",
    })
    const run = await convert({ cwd })
    expect(byRule(run)["info-contact"]).toBe("catalog exact")
  })
})

describe("Redocly, vacuum and ESLint configurations", () => {
  it("writes Redocly configurable rules in the Redocly dialect", async () => {
    const config = `rules:
  operation-summary: error
  rule/tag-description:
    subject: { type: Tag, property: description }
    message: Tag description is short.
    severity: error
    assertions: { minLength: 13 }
  rule/plugin:
    subject: { type: Tag }
    assertions: { my-plugin/check: true }
oas3_0Rules:
  rule/per-version:
    subject: { type: Info }
    assertions: { required: [contact] }
oas3_1Rules:
  rule/per-version:
    subject: { type: Info }
    assertions: { required: [license] }
`
    const cwd = tree({
      "redocly.yaml": config.replace(/ {2}rule\/plugin:[\s\S]*?(?=oas3_0Rules)/, ""),
      "api.yaml": API,
    })
    const run = await convertAndVerify({ cwd, file: "redocly.yaml", documents: ["api.yaml"] })
    expect(byRule(run)).toMatchObject({
      "rule/tag-description": "tree exact: Redocly dialect",
      "rule/per-version": "tree exact: Redocly dialect",
      "rule/per-version#2": "fallback not convertible: spec versions configure it differently",
      "operation-summary": "catalog exact",
    })
    expect(run.definitions["rule/tag-description"]).toMatchObject({
      dialect: "redocly",
      subject: { type: "Tag" },
    })
    expect(run.verification?.differences).toEqual([])
  })

  it("marks vacuum custom rules approximate and converts ESLint settings to catalog ids", async () => {
    const vacuum = tree({
      "vacuum.yaml": `extends: [[vacuum:oas, off]]\nrules:\n  my-title:\n    given: $.info\n    then: { field: title, function: truthy }\n    formats: [oas3]\n`,
    })
    expect(byRule(await convert({ cwd: vacuum, file: "vacuum.yaml" }))["my-title"]).toMatch(
      /fallback approximate: a vacuum/,
    )
    const eslint = tree({
      ".eslintrc.json": JSON.stringify({
        overrides: [
          {
            files: ["*.graphql"],
            extends: ["plugin:@graphql-eslint/schema-recommended"],
            rules: {
              "@graphql-eslint/no-anonymous-operations": "error",
              "@graphql-eslint/require-description": "error",
            },
          },
        ],
      }),
    })
    const run = await convertAndVerify({
      cwd: eslint,
      file: ".eslintrc.json",
      documents: ["x.graphql"],
    })
    expect(byRule(run)).toMatchObject({
      "@graphql-eslint/require-description": "catalog exact with options",
      "@graphql-eslint/no-anonymous-operations": expect.stringMatching(/^fallback not convertible: .*dropped/),
    })
    expect(run.verification).toBeUndefined()
  })

  it("leaves aspec-lint.yaml and buf.yaml as they are", async () => {
    const cwd = tree({
      "aspec-lint.yaml":
        "extends: [[spectral:oas, off]]\nrules:\n  info-contact: error\n  mine:\n    on: Api\n    then: { property: name, defined: true }\n",
      "buf.yaml": "version: v2\nlint:\n  use: [MINIMAL]\n",
      "api.yaml": API,
    })
    const native = await convertAndVerify({
      cwd,
      file: "aspec-lint.yaml",
      documents: ["api.yaml"],
    })
    expect(byRule(native)).toMatchObject({ mine: "tree exact", "info-contact": "catalog exact" })
    expect(native.verification?.differences).toEqual([])
    const buf = await convert({ cwd, file: "buf.yaml" })
    expect(buf.rules.every((r) => r.route === "catalog")).toBe(true)
  })

  it("sets catalog rules natively with --native", async () => {
    const cwd = tree({
      ".spectral.yaml": "extends: [[spectral:oas, off]]\nrules:\n  info-contact: error\n",
    })
    const run: ConvertRun = await convert({ cwd, files: [".spectral.yaml"], native: true })
    expect(run.rules.some((r) => r.output === "aspec-lint.yaml")).toBe(true)
  })
})
