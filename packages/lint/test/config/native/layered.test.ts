/* oxlint-disable unicorn/no-thenable -- declarative rules name their checks `then` */
// `aspec-lint.yaml` as the top layer: catalog settings, `import:` of vendor files in precedence order, Spectral rulesets
// extended by path, top-level `formats` and `parserOptions`, and protobuf modules (`buf.yaml` as the base layer).

import type { Ruleset } from "../../../src/core/index.ts"
import { loadCatalog, protoapiRulesetFor, type Catalog } from "../../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import type { RulesetValidationError } from "../../../src/config/errors.ts"
import type { LoaderIO } from "../../../src/config/io.ts"
import { LayeredRuleset } from "../../../src/config/layers/loaded.ts"
import { loadRuleset } from "../../../src/config/load.ts"
import { protoRuleset } from "../../../src/config/native/proto.ts"

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
})

const memory = (files: Readonly<Record<string, string>>): Partial<LoaderIO> => ({
  readFile: (file) => {
    const text = files[file]
    return text === undefined ? Promise.reject(new Error(`ENOENT: ${file}`)) : Promise.resolve(text)
  },
  listDirectory: () => Promise.resolve(undefined),
})

const load = (files: Readonly<Record<string, string>>) =>
  loadRuleset("/p/aspec-lint.yaml", { io: memory(files), catalog, compat: "auto" })

const errors = async (files: Readonly<Record<string, string>>): Promise<string[]> => {
  try {
    await load(files)
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error
    return error.errors.map((item: RulesetValidationError) => `${item.path.join("/")} ${item.message}`)
  }
  return []
}

const SPECTRAL = "extends: spectral:oas\nrules:\n  info-contact: off\n"
const REDOCLY = "rules:\n  info-contact: error\n  tag-description: error\n"

describe("aspec-lint.yaml layers", () => {
  it("merges imports below the configuration, a later import above an earlier one", async () => {
    const loaded = await load({
      "/p/aspec-lint.yaml":
        "import: [.spectral.yaml, { file: vendor/r.yaml, dialect: redocly }]\nrules:\n  tag-description: off\n",
      "/p/.spectral.yaml": SPECTRAL,
      "/p/vendor/r.yaml": REDOCLY,
    })
    expect(loaded).toBeInstanceOf(LayeredRuleset)
    if (!(loaded instanceof LayeredRuleset)) return
    expect(loaded.layers.map(({ file, dialect }) => [file, dialect])).toEqual([
      ["/p/aspec-lint.yaml", "native"],
      ["/p/vendor/r.yaml", "redocly"],
      ["/p/.spectral.yaml", "spectral"],
    ])
    const contact = loaded.merged.find(({ cell }) => cell.rule === "info-contact" && cell.version === "oas3_1")
    expect(contact).toMatchObject({ decision: "precedence", winner: { profile: "redocly", severity: 0 } })
    const tag = loaded.merged.find(({ cell }) => cell.rule === "tag-description" && cell.version === "oas3_1")
    expect(tag?.winner).toMatchObject({ profile: "native", enabled: false, origin: { layer: "/p/aspec-lint.yaml" } })
    expect(loaded.files).toEqual(["/p/aspec-lint.yaml", "/p/vendor/r.yaml", "/p/.spectral.yaml"])
  })

  it("rejects imports it cannot read or tell the kind of, and catalog ids that are unknown or ambiguous", async () => {
    expect(
      await errors({
        "/p/aspec-lint.yaml":
          "import: [.spectral.yaml, vendor.yaml, { file: a.yaml, dialect: redocly }, aspec-lint.yaml]\nrules:\n  nope: off\n  oas3-api-servers: off\n",
        "/p/vendor.yaml": "rules: {}\n",
      }),
    ).toEqual([
      'rules/nope #/rules/nope: unknown rule "nope"',
      expect.stringContaining('rules/oas3-api-servers #/rules/oas3-api-servers: Rule "oas3-api-servers" is ambiguous'),
      expect.stringContaining("import/0 #/import/0: ENOENT: /p/.spectral.yaml"),
      "import/1 #/import/1: cannot tell the configuration kind of /p/vendor.yaml: write { file, dialect: spectral | redocly | vacuum }",
      "import/2 #/import/2: Could not read configuration /p/a.yaml: ENOENT: /p/a.yaml",
      "import/3 #/import/3: native configurations cannot be imported yet",
    ])
  })

  it("compiles settings of catalog rules its IR does not have", async () => {
    const loaded = await load({
      "/p/aspec-lint.yaml": `rules:
  info-description: error
  contact-properties: warn
apis:
  - name: legacy
    entry: legacy.yaml
    rules: { info-description: off }
overrides:
  - files: ["**/x.yaml"]
    rules: { info-description: hint }
`,
    })
    expect(loaded.ruleset.rules["info-description"]).toMatchObject({ severity: 0, code: "info-description" })
    expect(loaded.ruleset.rules["contact-properties"]?.canonical).toBe("info-contact-properties")
    expect(loaded.forSource("/p/legacy.yaml").rules["info-description"]?.enabled).toBe(false)
    expect(loaded.forSource("/p/a/x.yaml").rules["info-description"]?.severity).toBe(3)
    expect(loaded.forSource("/p/other.yaml").rules["info-description"]?.severity).toBe(0)
  })

  it("extends Spectral rulesets by path, with modes, and takes top-level formats and parser options", async () => {
    const loaded = await load({
      "/p/aspec-lint.yaml": `extends:
  - [rules/.spectral.yaml, all]
  - ./mine.yaml
  - ./theirs.yml
formats: [oas3]
parserOptions: { duplicateKeys: warn }
rules:
  op:
    on: Operation
    then: { property: description, defined: true }
`,
      "/p/rules/.spectral.yaml":
        "rules:\n  r1:\n    given: $\n    recommended: false\n    then: { function: truthy }\n",
      "/p/mine.yaml": "functions: []\nrules: {}\n",
      "/p/theirs.yml": "rules:\n  r2:\n    given: $.info\n    then: { function: truthy }\n",
    })
    expect(loaded.ruleset.rules["r1"]?.enabled).not.toBe(false)
    expect(loaded.ruleset.rules["r2"]?.type).toBe("spectral")
    expect(loaded.ruleset.rules["op"]?.formats?.map((format) => format.displayName)).toEqual(["OpenAPI 3.x"])
    expect(loaded.ruleset.parserOptions).toEqual({ duplicateKeys: 1, incompatibleValues: 0 })
    expect(loaded.files).toEqual(["/p/aspec-lint.yaml", "/p/rules/.spectral.yaml", "/p/mine.yaml", "/p/theirs.yml"])
    expect(await errors({ "/p/aspec-lint.yaml": "extends: [./gone/.spectral.yaml, ./x.js]\n" })).toEqual([
      expect.stringContaining("extends/0 #/extends/0: Spectral ruleset /p/gone/.spectral.yaml:"),
      expect.stringContaining("extends/1 #/extends/1: Spectral ruleset /p/x.js:"),
    ])
  })

  it("sets rules by result code", async () => {
    const builtin: Ruleset = {
      rules: {
        "x#2": { ...(await protoBase()).rules["protoapi-field-lower-snake-case"], name: "x#2", code: "x" } as never,
      },
      formats: [],
      parserOptions: { duplicateKeys: 0, incompatibleValues: 0 },
      locationOverrides: [],
    }
    const loaded = await loadRuleset("/p/aspec-lint.yaml", {
      io: memory({ "/p/aspec-lint.yaml": "extends: spectral:test\nrules:\n  x: off\n" }),
      builtins: { "spectral:test": builtin },
    })
    expect(loaded.ruleset.rules["x#2"]?.enabled).toBe(false)
  })
})

const protoBase = (): Promise<Ruleset> => Promise.resolve(protoapiRulesetFor(undefined))

describe("aspec-lint.yaml edge cases", () => {
  it("keeps a declarative rule named by an ambiguous vendor id as a custom rule", async () => {
    const loaded = await load({
      "/p/aspec-lint.yaml":
        "rules:\n  oas3-api-servers:\n    on: Operation\n    then: { property: description, defined: true }\n  info-description: error\n",
    })
    expect(loaded).toBeInstanceOf(LayeredRuleset)
    expect(loaded.ruleset.rules["oas3-api-servers"]?.type).toBe("native")
  })

  it("reads extends that are not rule files or that are remote", async () => {
    expect(await errors({ "/p/aspec-lint.yaml": "extends: [./list.yaml]\n", "/p/list.yaml": "- 1\n" })).toEqual([
      " #: must be an object",
    ])
    expect(await errors({ "/p/aspec-lint.yaml": "extends: [./x.json]\n", "/p/x.json": "[]" })).toEqual([
      " #: must be an object",
    ])
    expect(await errors({ "/p/aspec-lint.yaml": "extends: [https://example.com/r.yaml]\n" })).toEqual([
      expect.stringContaining("extends/0 #/extends/0: Spectral ruleset https://example.com/r.yaml:"),
    ])
  })

  it("passes remote hosts on to imported Redocly configurations", async () => {
    const loaded = await loadRuleset("/p/aspec-lint.yaml", {
      io: {
        ...memory({
          "/p/aspec-lint.yaml":
            "import: [redocly.yaml, { file: https://example.com/redocly.yaml, dialect: redocly }]\n",
          "/p/redocly.yaml": "extends: [https://example.com/r.yaml]\n",
        }),
        fetchText: () => Promise.resolve({ text: "rules: { info-contact: warn }\n", contentType: null }),
      },
      catalog,
      allowRemote: ["example.com"],
    })
    expect(loaded.files).toContain("https://example.com/r.yaml")
  })
})

describe("aspec-lint.yaml on protobuf modules", () => {
  it("adds its declarative rules and settings over the module's buf.yaml", async () => {
    const base = await protoBase()
    const files = {
      "/p/aspec-lint.yaml": `rules:
  protoapi-service-suffix: off
  FIELD_LOWER_SNAKE_CASE: warn
  op:
    on: Operation
    then: { property: description, defined: true }
overrides:
  - files: ["legacy/**"]
    rules: { protoapi-enum-pascal-case: off }
`,
    }
    const loaded = await load(files)
    const proto = loaded.forProto?.(base, "/p/a.proto")
    expect(proto?.rules["protoapi-service-suffix"]?.enabled).toBe(false)
    expect(proto?.rules["protoapi-field-lower-snake-case"]?.severity).toBe(1)
    expect(proto?.rules["op"]?.type).toBe("native")
    expect(loaded.forProto?.(base, "/p/legacy/a.proto")?.rules["protoapi-enum-pascal-case"]?.enabled).toBe(false)
    expect(loaded.forProto?.(base, null)?.rules["protoapi-enum-pascal-case"]?.enabled).not.toBe(false)
    const pure = await load({
      "/p/aspec-lint.yaml": "rules:\n  op:\n    on: Operation\n    then: { property: description, defined: true }\n",
    })
    expect(pure).not.toBeInstanceOf(LayeredRuleset)
    expect(pure.forProto?.(base, "/p/a.proto")?.rules["op"]?.type).toBe("native")
    const withSpectral = await loadRuleset("/p/aspec-lint.yaml", {
      io: memory({ "/p/aspec-lint.yaml": "extends: spectral:oas\nrules:\n  oas3-api-servers: off\n" }),
      catalog,
    })
    expect(withSpectral.forProto?.(base, "/p/a.proto")?.rules["oas3-api-servers"]).toBeUndefined()
    const layered = await loadRuleset("/p/aspec-lint.yaml", {
      io: memory({
        "/p/aspec-lint.yaml":
          "extends: spectral:oas\nrules:\n  oas3-api-servers: off\n  protoapi-service-suffix: warn\n",
      }),
      catalog,
    })
    expect(layered.forProto?.(base, "/p/a.proto")?.rules["protoapi-service-suffix"]?.severity).toBe(1)
    const custom = await loadRuleset("/p/aspec-lint.yaml", {
      io: memory({
        "/p/aspec-lint.yaml":
          "extends: [./rules/.spectral.yaml]\nrules:\n  custom-x: off\n  protoapi-service-suffix: warn\n",
        "/p/rules/.spectral.yaml": "rules:\n  custom-x:\n    given: $\n    then: { function: truthy }\n",
      }),
      catalog,
    })
    expect(custom.forProto?.(base, "/p/a.proto")?.rules["custom-x"]).toBeUndefined()
  })

  it("leaves out catalog names the module has no rule for", () => {
    const base = protoapiRulesetFor(undefined)
    const operation = {
      kind: "set" as const,
      name: "x",
      value: "off",
      place: { context: { source: "", locate: () => undefined }, path: [] },
    }
    const ruleset = protoRuleset({ base, own: base, operations: [operation], protoNames: () => ["missing"] })
    expect(Object.keys(ruleset.rules)).toEqual(Object.keys(base.rules))
  })
})
