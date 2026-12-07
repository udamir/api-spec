// The `redocly.yaml` front end. The `resolveConfig` and `mergeExtends` cases are Redocly CLI 2.87.0's
// (`packages/core/src/config/__tests__/config-resolvers.test.ts`, `utils.test.ts`, MIT) with their fixtures inline.

import { loadCatalog, type Catalog } from "../../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { defaultIO, type LoaderIO } from "../../../src/config/io.ts"
import { mergeExtends, names, rulesFor, sectionsOf, type Governance } from "../../../src/config/redocly/governance.ts"
import { readChecked, redoclyLayer, type RedoclyLoadOptions } from "../../../src/config/redocly/index.ts"
import { redoclyPreset } from "../../../src/config/redocly/presets.ts"

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

const DIR = "/r"

/** Redocly's `fixtures/resolve-config` files. */
const FIXTURES: Readonly<Record<string, string>> = {
  "local-config.yaml": `plugins:
  - plugin.js
extends:
  - test-plugin/all
rules:
  no-invalid-media-type-examples: error
  operation-description: error
  path-http-verbs-order: error
  operation-2xx-response: off
`,
  "local-config-with-file.yaml": `rules:
  no-invalid-media-type-examples: warn
  operation-4xx-response: off
  rule/tag-description:
    subject:
      type: Tag
      property: description
    message: Tag description must be at least 13 characters and end with a full stop.
    severity: error
    assertions:
      minLength: 13
      pattern: /\\.$/
plugins:
  - plugin.js
  - api/plugin.js
extends:
  - recommended
  - api/nested-config.yaml
  - test-plugin-nested/all
  - test-plugin/all
`,
  "api/nested-config.yaml": `plugins:
  - plugin.js
rules:
  operation-2xx-response: error
  rule/path-item-get-defined:
    subject:
      type: PathItem
      property: get
    message: Every path item must have a GET operation.
    assertions:
      defined: true
extends:
  - test-plugin-nested/all
`,
  "local-config-with-custom-function.yaml": `rules:
  rule/tag-description:
    subject: { type: Tag, property: description }
    severity: error
    assertions:
      test-plugin/checkWordsCount: { min: 3 }
plugins:
  - plugin.js
extends:
  - recommended
  - test-plugin/all
`,
  "local-config-with-wrong-custom-function.yaml": `rules:
  rule/tag-description:
    subject: { type: Tag, property: description }
    severity: error
    assertions:
      test-plugin/checkWordsCount2: { min: 3 }
plugins:
  - plugin.js
extends:
  - recommended
  - test-plugin/all
`,
  "local-config-with-circular.yaml": `extends:
  - local-config-with-circular.yaml
rules:
  operation-description: error
`,
}

const noop = (): void => undefined

/** Redocly's test plugins: `test-plugin` (plugin.js) and `test-plugin-nested` (api/plugin.js). */
const plugin = (id: string) => () => ({
  id,
  preprocessors: { oas2: { "description-preprocessor": noop } },
  rules: { oas3: { "openid-connect-url-well-known": noop } },
  decorators: { oas3: { "inject-x-stats": noop } },
  configs: { all: { rules: { "local/operation-id-not-test": "error", "boolean-parameter-prefixes": "error" } } },
  assertions: { checkWordsCount: noop },
})

const PLUGINS: Readonly<Record<string, unknown>> = {
  [`${DIR}/plugin.js`]: plugin("test-plugin"),
  [`${DIR}/api/plugin.js`]: plugin("test-plugin-nested"),
}

const io = (files: Readonly<Record<string, string>>, more: Partial<LoaderIO> = {}): LoaderIO => ({
  ...defaultIO,
  readFile: (file) => {
    const text = files[file] ?? FIXTURES[file.slice(DIR.length + 1)]
    return text === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(text)
  },
  importModule: (file) =>
    Object.hasOwn(PLUGINS, file) ? Promise.resolve(PLUGINS[file]) : Promise.reject(new Error(`no module ${file}`)),
  ...more,
})

const read = (config: string, more: Partial<RedoclyLoadOptions> = {}) =>
  readChecked(`${DIR}/redocly.yaml`, { io: io({ [`${DIR}/redocly.yaml`]: config }), catalog, ...more })

const errorsOf = async (promise: Promise<unknown>): Promise<string[]> => {
  try {
    await promise
  } catch (error) {
    return error instanceof AggregateError ? error.errors.map((item: Error) => item.message) : [String(error)]
  }
  return []
}

const BASE = "rules:\n  operation-2xx-response: warn\n"

describe("mergeExtends (Redocly's utils tests)", () => {
  it("works with empty extends", () => {
    expect(mergeExtends([]).rules).toEqual({})
  })

  it("works with configurable rules changing severity", () => {
    const merged = mergeExtends([
      { rules: { "rule/abc": { severity: "error", subject: "Operation" } } },
      { rules: { "rule/abc": "warn" } },
    ])
    expect(merged.rules).toEqual({ "rule/abc": { severity: "warn", subject: "Operation" } })
  })

  it("overwrites a version section only where it lists the rule, and reads versions over rules", () => {
    const merged = mergeExtends([
      { oas3_1Rules: { a: "error" } },
      { rules: { a: "warn", b: "warn" }, oas3_1Rules: { b: { severity: "error", x: 1 } } },
    ])
    expect(merged.oas3_1Rules).toEqual({ a: "warn", b: { severity: "warn", x: 1 } })
    expect(merged.oas2Rules).toEqual({})
    expect(rulesFor(merged, "oas2")).toEqual({ a: "warn", b: "warn" })
    expect(rulesFor(merged, "oas3_1")).toEqual({ a: "warn", b: { severity: "warn", x: 1 } })
    expect(names({ rules: { a: "off" } }, "oas2", "a")).toBe(true)
    expect(names({ oas2Rules: { a: "off" } }, "oas3_0", "a")).toBe(false)
    expect(sectionsOf({ rules: { a: "warn", b: 1, c: { severity: "off" } }, other: {} })).toEqual({
      rules: { a: "warn", c: { severity: "off" } },
    })
  })

  it("reads both Arazzo sections into arazzo1, arazzo1_1Rules over arazzo1Rules (D-110)", () => {
    const governance: Governance = {
      rules: { a: "warn" },
      arazzo1Rules: { a: "error", b: "warn" },
      arazzo1_1Rules: { b: "off", c: "error" },
    }
    expect(rulesFor(governance, "arazzo1")).toEqual({ a: "error", b: "off", c: "error" })
    expect(names(governance, "arazzo1", "c")).toBe(true)
    expect(names(governance, "oas3_1", "c")).toBe(false)
  })
})

describe("resolveConfig (Redocly's config-resolvers tests)", () => {
  it("has no recommended default once a configuration exists, and reads an empty extends as none", async () => {
    expect((await read(BASE)).governance.rules).toEqual({ "operation-2xx-response": "warn" })
    expect((await read(`${BASE}extends: []\n`)).governance.rules).toEqual({ "operation-2xx-response": "warn" })
  })

  it("merges presets in order", async () => {
    const recommended = (await read(`${BASE}extends: [recommended]\n`)).governance
    const minimal = (await read(`${BASE}extends: [minimal]\n`)).governance
    expect((await read(`${BASE}extends: [minimal, recommended]\n`)).governance).toEqual(recommended)
    expect((await read(`${BASE}extends: [recommended, minimal]\n`)).governance).toEqual(minimal)
  })

  it("extends a local file with a plugin preset", async () => {
    const config = await read(`${BASE}extends: [local-config.yaml]\n`)
    expect(config.governance.rules).toEqual({
      "boolean-parameter-prefixes": "error",
      "local/operation-id-not-test": "error",
      "no-invalid-media-type-examples": "error",
      "operation-2xx-response": "warn",
      "operation-description": "error",
      "path-http-verbs-order": "error",
    })
    expect(config.plugins.map(({ id }) => id)).toEqual(["test-plugin"])
  })

  it("extends a local file that extends a nested file", async () => {
    const config = await read("extends: [local-config-with-file.yaml]\n")
    expect(config.governance.rules?.["no-invalid-media-type-examples"]).toBe("warn")
    expect(config.governance.rules?.["operation-4xx-response"]).toBe("off")
    expect(config.governance.rules?.["operation-2xx-response"]).toBe("error")
    expect(config.plugins.map(({ id }) => id)).toEqual(["test-plugin", "test-plugin-nested"])
    expect(Object.keys(config.governance.rules ?? {}).filter((id) => id.startsWith("rule/"))).toEqual([
      "rule/path-item-get-defined",
      "rule/tag-description",
    ])
  })

  it("checks custom assertion functions of plugins", async () => {
    expect(await errorsOf(read("extends: [local-config-with-custom-function.yaml]\n"))).toEqual([])
    expect(await errorsOf(read("extends: [local-config-with-wrong-custom-function.yaml]\n"))).toEqual([
      "Plugin test-plugin doesn't export assertions function with name checkWordsCount2.",
    ])
    const missing = "rules:\n  rule/x:\n    subject: { type: Tag }\n    assertions: { nope/fn: 1, plain: 1 }\n"
    expect(await errorsOf(read(missing))).toEqual(["Plugin nope isn't found."])
  })

  it("resolves recommended-strict as recommended with every warn an error", () => {
    const recommended = redoclyPreset(catalog, "recommended")
    const strict = JSON.stringify(recommended).replaceAll('"warn"', '"error"')
    expect(redoclyPreset(catalog, "recommended-strict")).toEqual(JSON.parse(strict))
  })

  it("merges apis over the root without a recommended default", async () => {
    const apis = `apis:\n  petstore:\n    root: some/path\n    rules:\n      operation-4xx-response: error\n${BASE}`
    const [petstore] = (await read(apis)).apis
    expect(petstore?.governance.rules).toEqual({ "operation-2xx-response": "warn", "operation-4xx-response": "error" })
    expect(petstore?.root).toBe(`${DIR}/some/path`)
    const bare = (await read("apis:\n  petstore:\n    root: some/path\n")).apis[0]?.governance.rules
    expect(bare).toEqual({})
  })

  it("merges an API's extends over the root's", async () => {
    const config = `apis:
  petstore:
    root: some/path
    extends: [recommended, local-config.yaml]
    rules:
      operation-4xx-response: error
extends: [minimal]
${BASE}`
    const { apis, governance } = await read(config)
    const rules = apis[0]?.governance.rules
    expect(rules?.["operation-2xx-response"]).toBe("off")
    expect(rules?.["operation-4xx-response"]).toBe("error")
    expect(rules?.["operation-description"]).toBe("error")
    expect(rules?.["local/operation-id-not-test"]).toBe("error")
    expect(governance.rules?.["operation-2xx-response"]).toBe("warn")
    const inherited = `apis:\n  petstore:\n    root: some/path\nextends: [minimal]\n${BASE}`
    expect((await read(inherited)).apis[0]?.governance.rules?.["operation-2xx-response"]).toBe("warn")
  })

  it("rejects extends that are not strings, and stops at a file that extends itself", async () => {
    expect(await errorsOf(read("extends: [2]\n"))).toEqual([
      "Configuration format not detected in extends: values must be strings.",
    ])
    expect((await read("extends: [local-config-with-circular.yaml]\n")).governance.rules).toEqual({
      "operation-description": "error",
    })
  })
})

describe("redocly.yaml", () => {
  it("rejects what fast-lint cannot run", async () => {
    const config = `plugins: [plugin.js]
preprocessors: { a: on, b: off }
decorators: { remove-x-internal: on }
extends: [nope, test-plugin/none, other/all, missing.yaml, "", https://example.com/r.yaml]
rules:
  test-plugin/openid-connect-url-well-known: error
  info-contact: loud
`
    expect(await errorsOf(read(config))).toEqual([
      'preprocessor "a" changes the document before linting, which aspec lint does not do: remove it or set it to off',
      "Invalid config nope: there is no such built-in config.",
      "Invalid config test-plugin/none: plugin test-plugin doesn't export config with name none.",
      "Invalid config other/all: plugin other is not included.",
      `Could not read configuration ${DIR}/missing.yaml: ENOENT: ${DIR}/missing.yaml`,
      "Could not read configuration https://example.com/r.yaml: remote configuration https://example.com/r.yaml is not read: its host is not allowed (allowRemote)",
    ])
    const rules =
      "rules:\n  test-plugin/openid-connect-url-well-known: error\n  info-contact: loud\nplugins: [plugin.js]\n"
    expect(await errorsOf(read(rules))).toEqual([
      "test-plugin/openid-connect-url-well-known: plugin rules need Redocly's visitor API, which aspec lint does not run",
      'info-contact: invalid severity "loud" (error, warn or off)',
    ])
    expect(await errorsOf(read("plugins: [nope.js]\n"))).toEqual([
      `Plugin "nope.js" not found. no module ${DIR}/nope.js`,
    ])
    expect(await errorsOf(read("rules: [1\n"))).toHaveLength(1)
    expect(await errorsOf(read("- 1\n"))).toEqual(["a Redocly configuration must be an object"])
    expect(await errorsOf(readChecked("/none/redocly.yaml", { io: io({}), catalog }))).toEqual([
      "Could not read configuration /none/redocly.yaml: ENOENT: /none/redocly.yaml",
    ])
  })

  it("reads remote configurations from allowed hosts, relative entries against them", async () => {
    const remote: Record<string, string> = {
      "https://example.com/a/r.yaml": "extends: [./n.yaml]\nrules: { info-contact: warn }\n",
      "https://example.com/a/n.yaml": "rules: { info-license: error }\n",
    }
    const fetchText = (url: string) => Promise.resolve({ text: remote[url] ?? "", contentType: null })
    const config = await readChecked(`${DIR}/redocly.yaml`, {
      io: io({ [`${DIR}/redocly.yaml`]: "extends: [https://example.com/a/r.yaml, diff-recommended]\n" }, { fetchText }),
      catalog,
      allowRemote: ["example.com"],
    })
    expect(config.governance.rules).toEqual({ "info-contact": "warn", "info-license": "error" })
  })

  it("takes plugins exported as objects, lists of creators and default creators", async () => {
    const modules: Readonly<Record<string, unknown>> = {
      [`${DIR}/a.js`]: { id: "a", configs: { c: { rules: { "info-contact": "warn" } }, bad: 1 }, rules: { oas3: 1 } },
      [`${DIR}/b.js`]: [() => ({ id: "b" }), { id: "c", typeExtension: {} }, null, { noId: true }],
      [`${DIR}/d.js`]: { default: () => Promise.resolve({ id: "d" }) },
      "/pkg/e.js": { id: "e" },
    }
    const config = await readChecked(`${DIR}/redocly.yaml`, {
      io: io(
        { [`${DIR}/redocly.yaml`]: "plugins: [./a.js, b.js, /r/d.js, e-plugin, 3]\nextends: [a/c]\n" },
        {
          importModule: (file) => Promise.resolve(modules[file]),
          resolvePackage: (specifier) => (specifier === "e-plugin" ? "/pkg/e.js" : undefined),
        },
      ),
      catalog,
    })
    expect(config.plugins.map(({ id }) => id)).toEqual(["a", "b", "c", "d", "e"])
    expect(config.plugins.find(({ id }) => id === "c")?.typeExtension).toBe(true)
    expect(config.governance.rules).toEqual({ "info-contact": "warn" })
  })
})

const governanceOf = (rules: Governance["rules"]): string => JSON.stringify({ rules })

describe("the Redocly layer", () => {
  it("gives cells under the Redocly profile, explicit for the file's own settings", async () => {
    const config = await read(
      `extends: [minimal]\nrules:\n  info-contact: { severity: warn, message: x }\n  rule/a: { subject: { type: Tag }, assertions: { defined: true } }\n  rule/b: warn\n  nope: error\n  local/x: error\noas3_1Rules:\n  tag-description: error\n  overlay-only: error\n`,
    )
    const layer = redoclyLayer(catalog, config)
    const cells = layer.view(null, []).cells
    const contact = cells.find(({ cell }) => cell.rule === "info-contact" && cell.version === "oas3_1")
    expect(contact?.setting).toMatchObject({
      severity: 1,
      profile: "redocly",
      displayId: "info-contact",
      strength: "explicit",
      options: { message: "x" },
    })
    const tag = cells.filter(({ cell }) => cell.rule === "tag-description")
    expect(tag.map(({ cell, setting }) => [cell.version, setting.strength, setting.severity])).toContainEqual([
      "oas3_1",
      "explicit",
      0,
    ])
    expect(cells.find(({ cell }) => cell.rule === "document-schema")?.setting.strength).toBe("preset")
    expect(layer.notes).toEqual(["unknown Redocly rules (not run): nope, overlay-only"])
    expect(layer.view(null, []).custom).toEqual(["rule/a"])
    expect(governanceOf(config.governance.rules)).toContain("info-contact")
  })

  it("scopes documents by API root", async () => {
    const config = await read(
      "apis:\n  broken: 1\n  a@v1:\n    root: a.yaml\n    rules: { info-contact: error }\n  b:\n    rules: { info-contact: warn }\nrules: { info-contact: off }\n",
    )
    const layer = redoclyLayer(catalog, config)
    expect(layer.scoped).toBe(true)
    const severity = (source: string | null) =>
      layer.view(source, []).cells.find(({ cell }) => cell.rule === "info-contact")?.setting.severity
    expect(severity(null)).toBe(-1)
    expect(severity(`${DIR}/a.yaml`)).toBe(0)
    expect(layer.view(`${DIR}/a.yaml`, [])).toBe(layer.view(`${DIR}/a.yaml`, []))
    expect(severity(`${DIR}/other.yaml`)).toBe(-1)
  })
})

describe("Redocly presets", () => {
  it("leave out rules a preset row does not list", () => {
    const rule = catalog.rules.get("info-contact")
    if (rule === undefined) throw new Error("no info-contact")
    const alias = {
      vendor: "redocly" as const,
      id: "x",
      versions: ["oas2" as const],
      facets: null,
      composite: false,
      match: "same",
    }
    const fake: Catalog = {
      rules: new Map([
        ["r", { ...rule, id: "r", aliases: [{ ...alias, redocly: { oas2: [null, "warn", null, null, null] } }] }],
      ]),
      notRules: [],
      outOfScope: [],
    }
    expect(redoclyPreset(fake, "minimal").oas2Rules).toBeUndefined()
    expect(redoclyPreset(fake, "recommended").oas2Rules).toEqual({ x: "warn" })
  })
})
