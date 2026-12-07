// The vacuum ruleset front end. The rule set cases are vacuum 0.43.0's `rulesets/rulesets_test.go` (MIT) with their
// rulesets inline: the rules vacuum builds from a ruleset, by id and severity.

import { loadCatalog, loadNativeImplementations, type Catalog } from "../../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { defaultIO, type LoaderIO } from "../../../src/config/io.ts"
import { isVacuumRuleset } from "../../../src/config/vacuum/detect.ts"
import {
  buildVacuumRules,
  loadVacuumConfig,
  loadVacuumLayer,
  mergeDefinition,
  readVacuumRuleset,
} from "../../../src/config/vacuum/index.ts"

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

const io = (files: Readonly<Record<string, string>>): LoaderIO => ({
  ...defaultIO,
  readFile: (file) => {
    const text = files[file]
    return text === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(text)
  },
  fetchText: (url) => {
    const text = files[url]
    return text === undefined ? Promise.reject(new Error(`404 ${url}`)) : Promise.resolve({ text, contentType: null })
  },
})

/** The rules vacuum builds from a ruleset (`/r/vacuum.yaml`): id → severity, rule objects as `custom`. */
const rules = async (text: string, more: Readonly<Record<string, string>> = {}): Promise<Map<string, string>> => {
  const ruleset = await readVacuumRuleset("/r/vacuum.yaml", { io: io({ "/r/vacuum.yaml": text, ...more }) })
  const built = buildVacuumRules(catalog, ruleset)
  const out = new Map<string, string>()
  for (const [id, setting] of built.builtins) if (setting.severity !== "off") out.set(id, setting.severity)
  for (const name of built.custom.keys()) out.set(name, "custom")
  return out
}

const TOTAL = 72
const RECOMMENDED = 58
const OWASP = 26

describe("vacuum's built-in sets (rulesets_test.go)", () => {
  it("all, recommended and off", async () => {
    expect((await rules("extends: [[vacuum:oas, all]]")).size).toBe(TOTAL)
    expect((await rules("extends: [[vacuum:oas, recommended]]")).size).toBe(RECOMMENDED)
    expect((await rules("extends: vacuum:oas")).size).toBe(RECOMMENDED)
    expect((await rules("extends: [[spectral:oas, recommended]]")).size).toBe(RECOMMENDED)
    expect((await rules("extends: [[vacuum:oas, off]]")).size).toBe(0)
    expect((await rules("rules: {}")).size).toBe(0)
  })

  it("OWASP under both namespaces; a bare `vacuum:owasp` adds nothing, as in vacuum", async () => {
    expect((await rules("extends: [[spectral:oas, all], [spectral:owasp, all]]")).size).toBe(TOTAL + OWASP)
    expect((await rules("extends: [[vacuum:oas, all], [vacuum:owasp, recommended]]")).size).toBe(TOTAL + OWASP)
    expect((await rules("extends: [[vacuum:all, all]]")).size).toBe(TOTAL + OWASP)
    expect((await rules("extends: vacuum:all")).size).toBe(TOTAL + OWASP)
    expect((await rules("extends: [[vacuum:all, off]]")).size).toBe(0)
    expect((await rules("extends: [vacuum:owasp]")).size).toBe(0)
  })

  it("AsyncAPI and Arazzo sets replace the OpenAPI one, in vacuum's order", async () => {
    const asyncapi = await rules("extends: [[vacuum:oas, recommended], [vacuum:asyncapi, recommended]]")
    expect([...asyncapi.keys()].every((id) => id.startsWith("asyncapi"))).toBe(true)
    expect((await rules("extends: [[vacuum:asyncapi, all]]")).size).toBe(34)
    expect((await rules("extends: [asyncapi-recommended]")).size).toBe(30)
    expect((await rules("extends: [[vacuum:asyncapi, off]]")).size).toBe(0)
    // vacuum's 18 Arazzo rules less `arazzo-validation-incomplete`, a diagnostic and not a rule (design 15 §15.9)
    expect((await rules("extends: [[vacuum:arazzo, all]]")).size).toBe(17)
    expect((await rules("extends: [[spectral:arazzo, recommended]]")).size).toBe(15)
    expect((await rules("extends: [[vacuum:arazzo, off]]")).size).toBe(0)
    expect((await rules("extends: [[vacuum:json-schema, recommended]]")).size).toBe(0)
    expect((await rules("extends: [[vacuum:json-schema, all], [vacuum:json-schema, off]]")).size).toBe(0)
  })
})

describe("rule definitions (rulesets_test.go)", () => {
  it("Rec_OverrideNotFound, Rec_RemoveRule, Rec_SeverityInfo", async () => {
    expect((await rules("extends: [[vacuum:oas, recommended]]\nrules:\n  pizza-cake: false")).size).toBe(RECOMMENDED)
    const removed = await rules("extends: [[vacuum:oas, recommended]]\nrules:\n  operation-success-response: off")
    expect(removed.size).toBe(RECOMMENDED - 1)
    const info = await rules("extends: [[vacuum:oas, recommended]]\nrules:\n  operation-success-response: info")
    expect(info.get("operation-success-response")).toBe("info")
  })

  it("Off_EnableRules, Off_EnableRulesNotFound", async () => {
    const enabled = await rules(
      "extends: [[vacuum:oas, off]]\nrules:\n  operation-success-response: true\n  info-contact: true",
    )
    expect(Object.fromEntries(enabled)).toEqual({ "operation-success-response": "warn", "info-contact": "info" })
    expect((await rules("extends: [[vacuum:oas, off]]\nrules:\n  chewy-dinner: true\n  burpy-baby: true")).size).toBe(0)
  })

  it("All_NewRule, All_NewRuleReplace", async () => {
    const rule = "\n    description: yummy\n    given: $.info\n    then:\n      function: truthy"
    expect((await rules(`extends: [[vacuum:oas, all]]\nrules:\n  fish-cakes:${rule}`)).size).toBe(TOTAL + 1)
    const replaced = await rules(`extends: [[vacuum:oas, all]]\nrules:\n  info-contact:${rule}`)
    expect(replaced.size).toBe(TOTAL)
    expect(replaced.get("info-contact")).toBe("custom")
  })

  it("OwaspOff_EnableSpecificRule, OffSeverityShorthandEnablesRule", async () => {
    const one = await rules(
      "extends:\n  - [vacuum:oas, all]\n  - [vacuum:owasp, off]\nrules:\n  owasp-integer-format: true",
    )
    expect(one.has("owasp-integer-format")).toBe(true)
    expect(one.has("owasp-no-numeric-ids")).toBe(false)
    const shorthand = await rules(
      "extends:\n  - [spectral:oas, off]\n  - [vacuum:owasp, off]\nrules:\n  operation-operationId: warn\n  owasp-integer-format: info\n  operation-tags: 'off'\n  no-such-rule: error",
    )
    expect(Object.fromEntries(shorthand)).toEqual({ "operation-operationId": "warn", "owasp-integer-format": "info" })
  })

  it("an OWASP id is unknown unless an OWASP set is extended", async () => {
    expect((await rules("extends: [[vacuum:oas, off]]\nrules:\n  owasp-integer-format: true")).size).toBe(0)
  })
})

describe("extended ruleset files (rulesets_test.go)", () => {
  const base =
    "rules:\n  no-204:\n    description: base\n    severity: warn\n    given: $.paths\n    then:\n      function: truthy\n"

  it("GetExtendsLocalSpec_Single and Multi_Chain", async () => {
    expect(Object.fromEntries(await rules("extends: base.yaml", { "/r/base.yaml": base }))).toEqual({
      "no-204": "custom",
    })
    const chain = await rules("extends: [[vacuum:oas, all], mid.yaml]", {
      "/r/mid.yaml": "extends: base.yaml\nrules:\n  mid-rule: false",
      "/r/base.yaml": base,
    })
    expect(chain.size).toBe(TOTAL + 1)
  })

  it("Chain_Loop ends; an extended file adds vacuum's OpenAPI and Arazzo sets", async () => {
    const loop = await rules("extends: a.yaml", { "/r/a.yaml": `extends: vacuum.yaml\n${base}` })
    expect(loop.size).toBe(1)
    expect((await rules("extends: a.yaml", { "/r/a.yaml": "extends: [[vacuum:oas, recommended]]" })).size).toBe(
      RECOMMENDED,
    )
    expect((await rules("extends: a.yaml", { "/r/a.yaml": "extends: [[vacuum:oas, all]]" })).size).toBe(TOTAL)
    expect((await rules("extends: a.yaml", { "/r/a.yaml": "extends: [[vacuum:arazzo, all]]" })).size).toBe(17)
  })

  it("ExtendsSeverityShorthandPreservesInheritedCustomRule, ExtendsTruePreservesInheritedCustomRule", async () => {
    const severity = await readVacuumRuleset("/r/vacuum.yaml", {
      io: io({ "/r/vacuum.yaml": "extends: base.yaml\nrules:\n  no-204: error", "/r/base.yaml": base }),
    })
    expect(severity.rules.get("no-204")).toMatchObject({ description: "base", severity: "error" })
    const enabled = await readVacuumRuleset("/r/vacuum.yaml", {
      io: io({ "/r/vacuum.yaml": "extends: base.yaml\nrules:\n  no-204: true", "/r/base.yaml": base }),
    })
    expect(enabled.rules.get("no-204")).toMatchObject({ description: "base" })
  })

  it("remote extends need an allowed host", async () => {
    const files = { "/r/vacuum.yaml": "extends: https://x.test/base.yaml", "https://x.test/base.yaml": base }
    await expect(readVacuumRuleset("/r/vacuum.yaml", { io: io(files) })).rejects.toThrow()
    const ruleset = await readVacuumRuleset("/r/vacuum.yaml", { io: io(files), allowRemote: true })
    expect(ruleset.files).toEqual(["/r/vacuum.yaml", "https://x.test/base.yaml"])
  })
})

describe("reading", () => {
  it("rejects files vacuum cannot read", async () => {
    const read = (text: string) => readVacuumRuleset("/r/vacuum.yaml", { io: io({ "/r/vacuum.yaml": text }) })
    await expect(read("rules: [")).rejects.toThrow("/r/vacuum.yaml")
    await expect(read("- a")).rejects.toThrow("a vacuum ruleset is an object")
    await expect(read("rules: 1")).rejects.toThrow('"rules" must be an object')
    await expect(readVacuumRuleset("/r/none.yaml", { io: io({}) })).rejects.toThrow("ENOENT")
  })

  it("reads JSON rulesets, aliases and formats", async () => {
    const ruleset = await readVacuumRuleset("/r/v.json", {
      io: io({
        "/r/v.json": '{"extends":[["vacuum:oas","off"],["bad"],1],"aliases":{"A":["$.info"]},"formats":["oas3"]}',
      }),
    })
    expect(ruleset.aliases).toEqual({ A: ["$.info"] })
    expect(ruleset.formats).toEqual(["oas3"])
  })
})

const load = (text: string) =>
  loadVacuumLayer("/r/vacuum.yaml", { io: io({ "/r/vacuum.yaml": text }), catalog }).then((layer) => ({
    layer,
    view: layer.view(null, []),
  }))

describe("the layer", () => {
  it("cells by vacuum id: extended ones preset, written ones explicit, removed ones off", async () => {
    const { layer, view } = await load(
      "extends: [[vacuum:oas, recommended]]\nrules:\n  operation-tags: off\n  info-contact: error\n  nope: warn",
    )
    expect(layer.dialect).toBe("vacuum")
    const of = (id: string) => view.cells.find((cell) => cell.setting.displayId === id)?.setting
    expect(of("operation-tags")).toMatchObject({ enabled: false, strength: "explicit", profile: "native" })
    expect(of("info-contact")).toMatchObject({ severity: 0, strength: "explicit" })
    expect(of("operation-operationId")).toMatchObject({ strength: "preset" })
    expect(layer.notes).toEqual(['unknown vacuum rule "nope" (ignored, as vacuum does)'])
  })

  it("rule objects: Spectral rules with vacuum's members and formats; unknown functions noted", async () => {
    const { view, layer } = await load(`rules:
  title-z:
    id: title-z
    category: { id: info }
    howToFix: rename it
    type: style
    severity: error
    formats: [oas3, asyncapi3, json-schema]
    given: $.info
    then:
      field: title
      function: pattern
      functionOptions: { match: "^Z" }
  info-contact:
    severity: hint
    given: $.info
    then: { field: contact, function: truthy }
  custom-go:
    given: $
    then: [{ function: oasOpSuccessResponse }]
`)
    expect(view.custom).toEqual(["title-z"])
    expect(Object.keys(view.rules).sort()).toEqual(["info-contact", "title-z"])
    expect(view.cells.find((cell) => cell.setting.displayId === "info-contact")?.setting.severity).toBe(3)
    expect(layer.notes).toEqual([
      'vacuum rule "custom-go" uses functions aspec lint does not have (not run): oasOpSuccessResponse',
    ])
  })

  it("a rule object turned off keeps its cells off", async () => {
    const { view } = await load(
      "rules:\n  info-contact:\n    severity: 'off'\n    given: $.info\n    then: { function: truthy }",
    )
    expect(view.cells.find((cell) => cell.setting.displayId === "info-contact")?.setting.enabled).toBe(false)
  })
})

describe("merging definitions and detection", () => {
  it("mergeDefinition: the extending file wins, `true` and severities keep an inherited rule object", () => {
    const rule = { given: "$", severity: "warn" }
    expect(mergeDefinition(undefined, rule)).toBe(rule)
    expect(mergeDefinition(true, rule)).toBe(rule)
    expect(mergeDefinition("error", rule)).toEqual({ given: "$", severity: "error" })
    expect(mergeDefinition("off", rule)).toBe("off")
    expect(mergeDefinition(false, "warn")).toBe(false)
  })

  it("isVacuumRuleset: an `extends` naming one of vacuum's own sets", () => {
    expect(isVacuumRuleset({ extends: [["vacuum:oas", "all"]] })).toBe(true)
    expect(isVacuumRuleset({ extends: "asyncapi-recommended" })).toBe(true)
    expect(isVacuumRuleset({ extends: [["spectral:oas", "all"], "./x.yaml"] })).toBe(false)
    expect(isVacuumRuleset({ rules: {} })).toBe(false)
    expect(isVacuumRuleset(null)).toBe(false)
  })
})

describe("loading", () => {
  it("loadVacuumConfig: one layer, vacuum's ids as result codes", async () => {
    const files = {
      "/r/vacuum.yaml":
        "extends: [[vacuum:oas, off]]\nformats: [oas3, json-schema-draft-07]\naliases: { Info: ['$.info'] }\nrules:\n  info-contact: error\n  title:\n    formats: oas3\n    given: '#Info'\n    then: { field: title, function: truthy }",
    }
    const loaded = await loadVacuumConfig("/r/vacuum.yaml", {
      io: io(files),
      catalog,
      builtins: {},
      implementations: await loadNativeImplementations(),
    })
    const codes = Object.values(loaded.ruleset.rules).map((rule) => rule.code ?? rule.name)
    expect(codes.toSorted()).toEqual(["info-contact", "title"])
  })
})

describe("edge cases", () => {
  it("other strings change nothing; `true` takes the built-in severity; unknown ids are noted", async () => {
    const built = buildVacuumRules(
      catalog,
      await readVacuumRuleset("/r/vacuum.yaml", {
        io: io({
          "/r/vacuum.yaml": "extends: [[vacuum:oas, off]]\nrules:\n  info-contact: maybe\n  nope: 'off'\n  odd: [1]",
        }),
      }),
    )
    expect([...built.builtins]).toEqual([])
    expect(built.notes).toEqual(['unknown vacuum rule "nope" (ignored, as vacuum does)'])
    expect([...built.custom.keys()]).toEqual(["odd"])
  })

  it("a remote ruleset's relative extends, and a layer with allowed hosts", async () => {
    const files = { "https://x.test/v.yaml": "extends: base.yaml", "https://x.test/base.yaml": "rules: { a: false }" }
    const ruleset = await readVacuumRuleset("https://x.test/v.yaml", { io: io(files), allowRemote: ["x.test"] })
    expect(ruleset.files).toEqual(["https://x.test/v.yaml", "https://x.test/base.yaml"])
    const layer = await loadVacuumLayer("https://x.test/v.yaml", { io: io(files), catalog, allowRemote: true })
    expect(layer.files).toHaveLength(2)
  })

  it("rule objects with formats that are not names, and arrays as definitions", async () => {
    const layer = await loadVacuumLayer("/r/vacuum.yaml", {
      io: io({
        "/r/vacuum.yaml":
          "rules:\n  t:\n    formats: [1, oas2]\n    given: $\n    then: { function: truthy }\n  list: [1]",
      }),
      catalog,
    })
    expect(Object.keys(layer.view(null, []).rules)).toEqual(["t"])
  })
})
