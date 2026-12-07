/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
// `aspec lint convert --emit ts` (design chapter 16 §16.7.3): Spectral rules as TypeScript tree rules (`defineRule`)
// with Spectral's functions run by `spectralKernel` and `hosted`, the module `aspec-lint.yaml` names, and the
// verification of the converted configuration with the module loaded.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import type { LoadedRuleset } from "../../src/config/index.ts"
import { createLinter } from "../../src/linter/lint.ts"
import {
  convert,
  convertAndVerify,
  convertedOf,
  RULES_MODULE,
  unproven,
  type RuleConversion,
} from "../../src/convert/index.ts"

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

const tree = (files: Readonly<Record<string, string>>): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-convert-ts-")))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return dir
}

const byRule = (rules: readonly RuleConversion[]): Record<string, string> =>
  Object.fromEntries(
    rules.map((rule) => [
      rule.rule,
      `${rule.output} ${rule.fidelity}${rule.reason === undefined ? "" : `: ${rule.reason}`}`,
    ]),
  )

const API = `openapi: 3.1.0
info: { title: Pet, version: "1" }
tags: [{ name: b }, { name: a }]
paths:
  /a:
    get: { $ref: "#/components/x" }
    put: { description: ok, deprecated: true, responses: {} }
  b: {}
components:
  x: { responses: {} }
`

const SPECTRAL = `functions: [short, named, member]
rules:
  op-desc:
    formats: [oas3]
    given: ["$.paths[*][*]", "$..get"]
    message: "{{property}} missing: {{error}}"
    severity: warn
    then:
      - { field: description, function: truthy }
      - { field: summary, function: defined }
  info-title:
    formats: [oas3]
    given: $.info
    severity: error
    description: titles are long
    documentationUrl: https://example.com/info-title
    then: { field: title, function: short, functionOptions: { min: 5, "x-y": [1, true, null] } }
  named:
    formats: [oas3]
    given: $.info
    resolved: false
    severity: hint
    then: { field: version, function: named }
  member:
    formats: [oas3]
    given: $.info
    severity: info
    then: { function: member }
  sorted-tags:
    formats: [oas3]
    given: $
    then: { field: tags, function: alphabetical, functionOptions: { keyedBy: name } }
  keys:
    formats: [oas3]
    given: ["$.paths[*]~", "$.paths"]
    then: { function: pattern, functionOptions: { match: "^/" } }
  filtered:
    formats: [oas3]
    given: "$.paths[*][?(@.deprecated)]"
    then: { field: description, function: truthy }
  loose:
    formats: [oas3]
    given: "$.paths[*][?(@.deprecated == true)]"
    then: { field: description, function: truthy }
  minor:
    given: $.info
    formats: [aas2_6]
    then: { field: title, function: truthy }
  any-format:
    given: $.info
    then: { field: title, function: truthy }
`

const FUNCTIONS = {
  "functions/short.js":
    "module.exports = (input, options, context) =>\n  typeof input === 'string' && input.length < options.min ? [{ message: `${context.rule.name}: too short` }] : undefined\n",
  "functions/named.js": "export default (input) => (input === '1' ? [{ message: 'version one' }] : undefined)\n",
  "functions/member.js": "module.exports = (input) => (input.title === 'Pet' ? [{ message: 'pet' }] : [])\n",
}

/** A verification that found the converted configuration's rule errors. */
const verificationOf = (messages: readonly string[]) => ({
  documents: 1,
  mutations: 0,
  original: 0,
  converted: 1,
  differences: messages.map(ruleError),
  rules: new Map(),
})

/** A rule error the converted configuration gave. */
const ruleError = (message: string) => ({
  side: "converted" as const,
  result: {
    code: "rule-error",
    message,
    path: [],
    severity: 0 as const,
    range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  } as never,
})

describe("convert --emit ts", () => {
  it("writes Spectral rules as defineRule modules, verified identical", async () => {
    const cwd = tree({ ".spectral.yaml": SPECTRAL, "api.yaml": API, ...FUNCTIONS })
    const run = await convertAndVerify({ cwd, emit: "ts", documents: ["api.yaml"] })
    expect(byRule(run.rules)).toEqual({
      "op-desc": "aspec-lint.rules.ts exact",
      "info-title": "aspec-lint.rules.ts exact",
      named: "aspec-lint.rules.ts exact",
      member: "aspec-lint.rules.ts exact",
      "sorted-tags": "aspec-lint.rules.ts exact",
      keys: "aspec-lint.rules.ts exact",
      filtered: "aspec-lint.yaml exact",
      loose: "import: .spectral.yaml not convertible: the filter @.deprecated == true has no declarative form",
      minor: "aspec-lint.yaml exact",
      "any-format":
        "import: .spectral.yaml approximate: no formats: Spectral runs the rule on documents of any format, path targets on API documents only",
    })
    expect(run.verification?.differences).toEqual([])
    expect(run.verification?.original).toBeGreaterThan(0)
    expect(run.module?.file).toBe(join(cwd, RULES_MODULE))
    expect(run.text).toContain("op-desc: { module: ./aspec-lint.rules.ts }")
    expect(run.module?.text).toMatchSnapshot()
  })

  it("writes approximate conversions with --accept approximate, vacuum's as approximate", async () => {
    const cwd = tree({ ".spectral.yaml": SPECTRAL, "api.yaml": API, ...FUNCTIONS })
    const run = await convert({ cwd, emit: "ts", acceptApproximate: true })
    expect(byRule(run.rules)["any-format"]).toMatch(/^aspec-lint.rules.ts approximate: no formats/)
    expect(run.module?.text).toContain('families: ["openapi", "asyncapi", "arazzo"],')
    const vacuum = tree({
      "vacuum.yaml": `extends: [[vacuum:oas, off]]\nrules:\n  my-title:\n    given: $.info\n    then: { field: title, function: truthy }\n    formats: [oas3]\n`,
    })
    expect(byRule((await convert({ cwd: vacuum, file: "vacuum.yaml", emit: "ts" })).rules)["my-title"]).toMatch(
      /^import: vacuum.yaml approximate: a vacuum custom rule/,
    )
    const accepted = await convert({ cwd: vacuum, file: "vacuum.yaml", emit: "ts", acceptApproximate: true })
    expect(byRule(accepted.rules)["my-title"]).toMatch(/^aspec-lint.rules.ts approximate: a vacuum custom rule/)
  })

  it("converts a rule on keys only, whose keys the verifier's mutations leave alone", async () => {
    const keys = `rules:\n  path-keys:\n    formats: [oas3]\n    given: $.paths[*]~\n    then: { function: pattern, functionOptions: { match: "^/" } }\n`
    const cwd = tree({ ".spectral.yaml": keys, "api.yaml": API })
    const run = await convertAndVerify({ cwd, emit: "ts", documents: ["api.yaml"] })
    expect(byRule(run.rules)["path-keys"]).toBe("aspec-lint.rules.ts exact")
    expect(run.verification?.differences).toEqual([])
  })

  it("keeps functions it cannot import, async functions and options with no source form, with the reason", async () => {
    const cwd = tree({
      "ruleset.js": `const inline = (input) => (input ? [] : [{ message: "x" }])
const later = async () => []
const { truthy } = require("@stoplight/spectral-functions")
const { own } = require("./fns.js")
const formats = [require("@stoplight/spectral-formats").oas3]
module.exports = {
  rules: {
    inline: { formats, given: "$.info", then: { function: inline } },
    later: { formats, given: "$.info", then: { function: later } },
    option: { formats, given: "$.info", then: { field: "title", function: own, functionOptions: { f: () => 1 } } },
    big: { formats, given: "$.info", then: { field: "title", function: own, functionOptions: { n: Infinity } } },
    own: { formats, given: "$.info", then: { field: "title", function: own } },
    plain: { formats, given: "$.info", then: { field: "title", function: truthy } },
    regex: { formats, given: "$.info", then: { field: "title", function: require("@stoplight/spectral-functions").pattern, functionOptions: { match: /^P/i } } },
    uncertified: { formats, given: "$.info^", then: { function: truthy } },
    empty: { formats, given: "$.info", then: [] },
    unbounded: { given: "$.info", then: { field: "title", function: require("@stoplight/spectral-functions").pattern, functionOptions: { match: "^P", notMatch: undefined } } },
  },
}
`,
      "fns.js": "exports.own = (input) => (input === 'x' ? [{ message: 'x' }] : [])\n",
    })
    const run = await convert({ cwd, file: "ruleset.js", emit: "ts" })
    expect(byRule(run.rules)).toEqual({
      inline: "import: ruleset.js not convertible: the function inline is exported by no module the ruleset loaded",
      later: "import: ruleset.js not convertible: the function later is asynchronous, which is not hosted",
      option: "import: ruleset.js not convertible: function options hold a value with no source form (function)",
      big: "import: ruleset.js not convertible: a number JSON cannot write",
      regex: "aspec-lint.rules.ts exact",
      own: "aspec-lint.rules.ts exact",
      plain: "aspec-lint.rules.ts exact",
      uncertified: "import: ruleset.js not convertible: $.info^: parent",
      empty: "import: ruleset.js not convertible: it has no then items",
      unbounded:
        "import: ruleset.js approximate: no formats: Spectral runs the rule on documents of any format, path targets on API documents only",
    })
    expect(run.module?.text).toContain('functionOptions: { match: new RegExp("^P", "i") }')
    expect(run.module?.text).toContain('import __fnModule0 from "./fns.js"')
    expect(run.module?.text).toContain("hosted(__fnModule0.own, ")
  })

  it("loads the converted configuration with its module from text", async () => {
    const cwd = tree({ ".spectral.yaml": SPECTRAL, ...FUNCTIONS })
    const run = await convert({ cwd, emit: "ts" })
    const loaded = await convertedOf(run)
    expect(Object.keys(loaded.ruleset.rules)).toEqual(expect.arrayContaining(["op-desc", "named", "keys"]))
    // the configuration without a module reads other files from disk
    const plain = await convert({ cwd })
    expect(plain.module).toBeUndefined()
    expect(Object.keys((await convertedOf(plain)).ruleset.rules)).toContain("op-desc")
  })

  it("mutates the first documents a rule matches, at most 24 times per rule", async () => {
    const documents = ["a", "b", "c", "d", "e"].map((name) => `${name}.yaml`)
    const cwd = tree({
      ".spectral.yaml":
        "rules:\n  ops:\n    formats: [oas3]\n    given: $.paths[*][*]\n    then: { field: description, function: truthy }\n",
      ...Object.fromEntries(documents.map((name) => [name, API])),
    })
    const run = await convertAndVerify({ cwd, emit: "ts", documents })
    expect(run.verification?.mutations).toBe(24)
    expect(run.verification?.differences).toEqual([])
  })

  it("reports a hosted function that throws under its own name, as Spectral does", async () => {
    const cwd = tree({
      ".spectral.yaml": `functions: [explode, quiet]
rules:
  explodes:
    formats: [oas3]
    given: $.paths[*][*]
    then: { field: description, function: explode }
  quiet:
    formats: [oas3]
    given: $.info
    resolved: false
    then: { function: quiet }
`,
      "functions/explode.js":
        "module.exports = function explode(input) {\n  if (input === 'ok') throw new Error('no ' + input)\n}\n",
      "functions/quiet.js": "module.exports = function quiet() {\n  throw 'not an error'\n}\n",
      "api.yaml": API,
    })
    const run = await convertAndVerify({ cwd, emit: "ts", documents: ["api.yaml"] })
    expect(byRule(run.rules)).toEqual({
      explodes: "aspec-lint.rules.ts exact",
      quiet: "aspec-lint.rules.ts exact",
    })
    expect(run.verification?.differences).toEqual([])
    // the same rule errors on the tree route (the converted module) and on the automaton (Spectral's rules)
    const errorsOf = async (ruleset: string | LoadedRuleset): Promise<string[]> => {
      const results = await createLinter({ discover: false, ruleset }).lint({
        text: API,
        source: join(cwd, "api.yaml"),
      })
      return results.filter((result) => result.code === "rule-error").map((result) => result.message)
    }
    const expected = [
      'Rule "quiet": Function "quiet" threw an exception',
      'Rule "explodes": Function "explode" threw an exception: no ok',
    ]
    expect(await errorsOf(join(cwd, ".spectral.yaml"))).toEqual(expected)
    expect(await errorsOf(await convertedOf(run))).toEqual(expected)
  })

  it("attributes a rule error to the rule its message names", () => {
    const result = { file: "f", text: "", sources: [], definitions: {}, targets: [], notes: [] }
    const rules: RuleConversion[] = ["a", "b"].map((rule) => ({
      rule,
      source: "s",
      route: "tree",
      fidelity: "exact",
      output: RULES_MODULE,
    }))
    expect([
      ...unproven({ ...result, rules }, verificationOf(['Rule "a": Function "visit" threw an exception'])),
    ]).toEqual([["a", "exact, and the verification found differences"]])
    expect(unproven({ ...result, rules }, verificationOf(["something else"])).size).toBe(2)
  })

  it("writes the module the API check compiles against the public entries (packages/api-check type-tests)", async () => {
    const typeTests = join(import.meta.dirname, "../../../api-check/type-tests")
    const cwd = tree({
      ".spectral.yaml": RULESET,
      "converted-functions/version-one.js": readFileSync(join(typeTests, "converted-functions/version-one.js"), "utf8"),
    })
    const run = await convert({ cwd, emit: "ts" })
    expect(run.module?.text).toBe(readFileSync(join(typeTests, "converted.ts"), "utf8"))
  })
})

/** The ruleset of the API check's `converted` type test. */
const RULESET = `functionsDir: converted-functions
functions: [version-one]
rules:
  operation-described:
    description: Operations have a description and a summary
    message: "{{property}}: {{error}}"
    formats: [oas3]
    given: ["$.paths[*][*]", "$..get"]
    then:
      - { field: description, function: truthy }
      - { field: summary, function: defined }
  tags-sorted:
    formats: [oas2, oas3]
    severity: info
    given: $
    then: { field: tags, function: alphabetical, functionOptions: { keyedBy: name } }
  path-keys:
    formats: [oas3_1]
    severity: error
    given: ["$.paths[*]~", "$.paths"]
    then: { function: pattern, functionOptions: { match: "^/" } }
  version-one:
    formats: [oas3]
    resolved: false
    severity: hint
    given: $.info
    then: { field: version, function: version-one }
`
