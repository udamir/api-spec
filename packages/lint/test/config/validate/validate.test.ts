/* oxlint-disable unicorn/no-thenable -- Spectral rule definitions have a `then` member */
import { createRequire } from "node:module"
import { coreFunctions } from "../../../src/rules/functions.ts"
import { oas2, oas3 } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { RulesetValidationError } from "../../../src/config/errors.ts"
import { assertValidRuleset } from "../../../src/config/validate/index.ts"

const require = createRequire(import.meta.url)
const spectral = require("@stoplight/spectral-core") as {
  assertValidRuleset: (ruleset: unknown, format: string) => void
}
const formats = require("@stoplight/spectral-formats") as Record<string, unknown>
const functions = require("@stoplight/spectral-functions") as Record<string, unknown>

type Outcome = "valid" | { code: string; message: string; path: readonly string[] }[]

const outcome = (validate: () => void): Outcome => {
  try {
    validate()
    return "valid"
  } catch (error) {
    const errors =
      error instanceof AggregateError ? (error.errors as RulesetValidationError[]) : [error as RulesetValidationError]
    return errors.map((e) => ({ code: e.code, message: e.message, path: [...e.path].map(String) }))
  }
}

const withSpectral = (value: unknown): unknown => {
  if (value === coreFunctions["truthy"]) return functions["truthy"]
  if (value === coreFunctions["casing"]) return functions["casing"]
  if (value === oas2) return formats["oas2"]
  if (value === oas3) return formats["oas3"]
  if (Array.isArray(value)) return value.map(withSpectral)
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withSpectral(item)]))
}

const t = { function: coreFunctions["truthy"] }
const throwing = Object.assign(() => undefined, {
  validator: () => {
    throw new Error("boom")
  },
})
const throwingAggregate = Object.assign(() => undefined, {
  validator: () => {
    throw new AggregateError([new Error("one"), new Error("two")])
  },
})
const badValidator = Object.assign(() => undefined, { validator: 1 })

const CASES: Readonly<Record<string, unknown>> = {
  "not an object": 1,
  empty: {},
  extra: { rules: {}, foo: 1 },
  "two extras": { rules: {}, foo: 1, bar: 2 },
  "rules array": { rules: [] },
  "rules null": { rules: null },
  "rule string": { rules: { a: "bad" } },
  "rule number": { rules: { a: 5 } },
  "rule null": { rules: { a: null } },
  "rule array": { rules: { a: [] } },
  "rule true": { rules: { a: true } },
  "rule off": { rules: { a: "off" } },
  "rule without given": { rules: { a: { then: t } } },
  "rule empty": { rules: { a: {} } },
  "rule extra": { rules: { a: { given: "$", then: t, foo: 1 } } },
  "rule x-": { rules: { a: { given: "$", then: t, "x-a": 1 } } },
  "rule missing and extra": { rules: { a: { foo: 1 } } },
  "rule severity": { rules: { a: { given: "$", then: t, severity: "bad" } } },
  "rule severity number": { rules: { a: { given: "$", then: t, severity: 7 } } },
  "given not a path": { rules: { a: { given: "paths", then: t } } },
  "given array item": { rules: { a: { given: ["$", "x"], then: t } } },
  "given empty array": { rules: { a: { given: [], then: t } } },
  "given number": { rules: { a: { given: 1, then: t } } },
  "then without function": { rules: { a: { given: "$", then: {} } } },
  "then undefined function": { rules: { a: { given: "$", then: { function: undefined } } } },
  "then field": { rules: { a: { given: "$", then: { field: 1, function: coreFunctions["truthy"] } } } },
  "then string": { rules: { a: { given: "$", then: "x" } } },
  "then array string": { rules: { a: { given: "$", then: ["x"] } } },
  "then array second": { rules: { a: { given: "$", then: [t, { function: 1 }] } } },
  description: { rules: { a: { given: "$", then: t, description: 1 } } },
  recommended: { rules: { a: { given: "$", then: t, recommended: "x" } } },
  type: { rules: { a: { given: "$", then: t, type: "x" } } },
  "documentation url": { rules: { a: { given: "$", then: t, documentationUrl: "x" } } },
  "rule formats item": { rules: { a: { given: "$", then: t, formats: ["x"] } } },
  "rule formats": { rules: { a: { given: "$", then: t, formats: "x" } } },
  "valid formats": { rules: { a: { given: "$", then: t, formats: [oas2] } } },
  tags: { rules: { a: { given: "$", then: t, tags: "x" } } },
  "tags item": { rules: { a: { given: "$", then: t, tags: [1] } } },
  extensions: { rules: { a: { given: "$", then: t, extensions: 1 } } },
  resolved: { rules: { a: { given: "$", then: t, resolved: 1 } } },
  message: { rules: { a: { given: "$", then: t, message: 1 } } },
  "function options": {
    rules: { a: { given: "$", then: { function: coreFunctions["truthy"], functionOptions: { a: 1 } } } },
  },
  "function options in array": {
    rules: { a: { given: "$", then: [{ function: coreFunctions["casing"], functionOptions: { type: "x" } }] } },
  },
  "alias missing": { rules: { a: { given: "#Foo", then: t } } },
  "alias name": { aliases: { "1a": ["$"] }, rules: {} },
  "alias empty name": { aliases: { "": ["$"] }, rules: {} },
  "alias target": { aliases: { A: { targets: [{ given: ["$"] }] } }, rules: {} },
  "alias cycle": { aliases: { A: ["#B"], B: ["#A"] }, rules: { a: { given: "#A", then: t } } },
  "alias empty array": { aliases: { A: [] }, rules: {} },
  "alias string": { aliases: { A: "x" }, rules: {} },
  "alias given": { aliases: { A: ["x"] }, rules: {} },
  "alias given item": { aliases: { A: ["$", "#B"] }, rules: {} },
  "given item alias": { rules: { a: { given: ["$", "#Foo"], then: t } } },
  "alias targets empty": { aliases: { A: { targets: [] } }, rules: {} },
  "alias targets string": { aliases: { A: { targets: "x" } }, rules: {} },
  "alias without targets": { aliases: { A: {} }, rules: {} },
  "alias description": { aliases: { A: { description: 1, targets: [{ formats: [oas2], given: ["$"] }] } }, rules: {} },
  "alias target not object": { aliases: { A: { targets: [1] } }, rules: {} },
  "alias target format": { aliases: { A: { targets: [{ formats: [1], given: ["$"] }] } }, rules: {} },
  "alias target given": { aliases: { A: { targets: [{ formats: [oas2], given: ["x"] }] } }, rules: {} },
  "alias target given string": { aliases: { A: { targets: [{ formats: [oas2], given: "$" }] } }, rules: {} },
  "aliases array": { aliases: [], rules: {} },
  "alias nested missing": { aliases: { A: ["#B"] }, rules: { a: { given: "#A", then: t } } },
  "alias syntax": { aliases: { A: ["$"] }, rules: { a: { given: "#!", then: t } } },
  "scoped alias without formats": {
    aliases: { A: { targets: [{ formats: [oas2], given: ["#B"] }] } },
    rules: { a: { given: "#A", then: t } },
  },
  "scoped alias with formats": {
    aliases: { A: { targets: [{ formats: [oas2], given: ["#B"] }] } },
    rules: { a: { given: "#A", then: t, formats: [oas2] } },
  },
  "overrides empty": { overrides: [] },
  "override without files": { overrides: [{ rules: {} }] },
  "pointer override extra": { overrides: [{ files: ["a#/x"], rules: { a: "off" }, formats: [] }] },
  "pointer override without rules": { overrides: [{ files: ["a#/x"] }] },
  "pointer override rules": { overrides: [{ files: ["a#/x"], rules: 1 }] },
  "pointer override severity": { overrides: [{ files: ["a#/x"], rules: { a: "bad" } }] },
  "pointer override rule object": { overrides: [{ files: ["a#/x"], rules: { a: { given: "$", then: t } } }] },
  "override without rules": { overrides: [{ files: ["a"] }] },
  "override not object": { overrides: [1] },
  "override files empty": { overrides: [{ files: [], rules: {} }] },
  "override files hash": { overrides: [{ files: ["#"], rules: {} }] },
  "override files empty string": { overrides: [{ files: [""], rules: {} }] },
  "override files number": { overrides: [{ files: [1], rules: {} }] },
  "override rule": { overrides: [{ files: ["a"], rules: { a: "x" } }] },
  "overrides object": { overrides: {} },
  "override extends": { overrides: [{ files: ["a"], extends: [{ rules: { a: { given: "x", then: t } } }] }] },
  "override extends object": { overrides: [{ files: ["a"], extends: { rules: { a: { given: "x", then: t } } } }] },
  "override extends mode": { overrides: [{ files: ["a"], extends: [[{ rules: {} }, "strict"]] }] },
  "override extends number": { overrides: [{ files: ["a"], extends: 1 }] },
  "override extends item": { overrides: [{ files: ["a"], extends: [1] }] },
  "override aliases": {
    overrides: [{ files: ["a"], aliases: { B: ["$.b"] }, rules: { a: { given: "#B", then: t } } }],
  },
  "override alias missing": { overrides: [{ files: ["a"], rules: { a: { given: "#B", then: t } } }] },
  "override formats": { overrides: [{ files: ["a"], formats: [1], rules: {} }] },
  "override parser options": { overrides: [{ files: ["a"], parserOptions: 1, rules: {} }] },
  "parser options": { rules: {}, parserOptions: { duplicateKeys: "x" } },
  "parser options extra": { rules: {}, parserOptions: { foo: 1 } },
  "parser options not object": { rules: {}, parserOptions: 1 },
  "parser options valid": { rules: {}, parserOptions: { duplicateKeys: "off", incompatibleValues: 1 } },
  "documentation url ruleset": { rules: {}, documentationUrl: "nope" },
  "valid documentation url": { rules: {}, documentationUrl: "https://example.com/rules" },
  formats: { rules: {}, formats: [1] },
  "formats string": { rules: {}, formats: "x" },
  extends: { extends: 1 },
  "extends item": { extends: [1], rules: {} },
  "extends mode": { extends: [[{ rules: {} }, "strict"]] },
  functions: { rules: {}, functions: [] },
  "functions dir": { rules: {}, functionsDir: "x" },
  "x- member": { rules: {}, "x-foo": 1 },
  "ruleset description": { rules: {}, description: 1 },
  "extra and rule": { rules: { a: { given: "x", then: t } }, foo: 1 },
  "two errors": { rules: { a: { given: "x", then: t, severity: "bad" } } },
  "rule extra and bad given": { rules: { a: { given: "x", then: t, foo: 1 } } },
  "extra and parser options": { rules: {}, foo: 1, parserOptions: { duplicateKeys: "x" } },
  "alias in an extension": { extends: [{ aliases: { A: ["$.a"] }, rules: { r: { given: "#A", then: t } } }] },
  "alias missing in an extension tuple": {
    extends: [[{ aliases: { A: ["$"] }, rules: { r: { given: "#B", then: t } } }, "all"]],
  },
  "alias of an extension's override": {
    extends: [
      {
        aliases: { A: ["$"] },
        overrides: [{ files: ["x"], aliases: { B: ["$"] }, rules: { r: { given: "#B", then: t } } }],
      },
    ],
  },
  "alias of a nested extension": {
    extends: [{ extends: [{ aliases: { C: ["$"] }, rules: { r: { given: "#C", then: t } } }], rules: {} }],
  },
  "alias of an extension object": { extends: { aliases: { A: ["$"] }, rules: { r: { given: "#A", then: t } } } },
  "alias target without given": { aliases: { A: { targets: [{ formats: [oas2] }] } }, rules: {} },
  "alias of the parent of a nested extension": {
    extends: [{ aliases: { A: ["$"] }, extends: [{ rules: { r: { given: "#A", then: t } } }], rules: {} }],
  },
  "nested ruleset without rules": { overrides: [{ files: ["a"], extends: [{}] }] },
  "alias target with given": { aliases: { A: { targets: [{ formats: [oas2], given: ["$.a"] }] } }, rules: {} },
  "aliases not an object in an extension": { extends: [{ aliases: 1, rules: { r: { given: "#A", then: t } } }] },
  "alias of an extension, overrides not an array": { extends: [{ aliases: { A: ["$"] }, overrides: 1, rules: {} }] },
  "alias of an override without aliases": {
    aliases: { A: ["$"] },
    overrides: [{ files: ["x"], rules: { r: { given: "#A", then: t } } }],
  },
  "validator throws": { rules: { a: { given: "$", then: { function: throwing } } } },
  "validator throws an aggregate": { rules: { a: { given: "$", then: { function: throwingAggregate } } } },
  "validator not a function": { rules: { a: { given: "$", then: { function: badValidator } } } },
}

describe("assertValidRuleset (differential with spectral-core)", () => {
  it.each(Object.entries(CASES))("%s", (_name, ruleset) => {
    const expected = outcome(() => {
      spectral.assertValidRuleset(withSpectral(ruleset), "js")
    })
    expect(
      outcome(() => {
        assertValidRuleset(ruleset)
      }),
    ).toEqual(expected)
  })
})

describe("assertValidRuleset with errors of other packages", () => {
  it("keeps the code and path of a RulesetValidationError-shaped error thrown by a validator", () => {
    const fn = Object.assign(() => undefined, {
      validator: () => {
        throw new RulesetValidationError("invalid-function-options", "two", ["functionOptions"])
      },
    })
    expect(
      outcome(() => {
        assertValidRuleset({ rules: { a: { given: "$", then: { function: fn } } } })
      }),
    ).toEqual([{ code: "invalid-function-options", message: "two", path: ["rules", "a", "then", "functionOptions"] }])
  })
})

describe("assertValidRuleset with a source context", () => {
  const context = {
    source: "/r.yaml",
    locate: (path: readonly (string | number)[]) =>
      path.length === 0
        ? undefined
        : { start: { line: path.length, character: 0 }, end: { line: path.length, character: 1 } },
  }

  it("locates errors in the ruleset file", () => {
    let thrown: unknown
    try {
      assertValidRuleset({ rules: { a: { given: "x", then: t } } }, context)
    } catch (error) {
      thrown = error
    }
    const [first] = (thrown as AggregateError).errors as RulesetValidationError[]
    expect(first?.source).toBe("/r.yaml")
    expect(first?.range?.start.line).toBe(3)
  })

  it("gives the source of an invalid ruleset value", () => {
    expect(() => {
      assertValidRuleset(1, context)
    }).toThrow(expect.objectContaining({ source: "/r.yaml" }))
    expect(() => {
      assertValidRuleset({}, context)
    }).toThrow(expect.objectContaining({ source: "/r.yaml", range: undefined }))
  })
})
