// vacuum rulesets through the loader's entry points: `loadRuleset` tells a vacuum ruleset by its `extends`, and
// `aspec-lint.yaml` imports one with `dialect: vacuum`.

import { loadCatalog, type Catalog } from "../../../src/rules/index.ts"
import { beforeAll, describe, expect, it } from "vite-plus/test"
import type { LoaderIO } from "../../../src/config/io.ts"
import { LayeredRuleset } from "../../../src/config/layers/loaded.ts"
import { loadRuleset } from "../../../src/config/load.ts"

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

const codes = (loaded: {
  readonly ruleset: { readonly rules: Readonly<Record<string, { code?: string; name: string; enabled?: boolean }>> }
}) =>
  Object.values(loaded.ruleset.rules)
    .filter((rule) => rule.enabled !== false)
    .map((rule) => rule.code ?? rule.name)
    .toSorted()

describe("loadRuleset", () => {
  it("loads a YAML or JSON file that extends a vacuum set as a vacuum ruleset", async () => {
    const yaml = await loadRuleset("/p/rules.yaml", {
      io: memory({ "/p/rules.yaml": "extends: [[vacuum:oas, off]]\nrules:\n  info-contact: error\n" }),
      catalog,
    })
    expect(yaml).toBeInstanceOf(LayeredRuleset)
    expect(codes(yaml)).toEqual(["info-contact"])
    const json = await loadRuleset("/p/rules.json", {
      io: memory({ "/p/rules.json": '{"extends": "asyncapi-recommended"}' }),
      catalog,
      compat: "vacuum",
      allowRemote: false,
    })
    expect(json).toBeInstanceOf(LayeredRuleset)
  })

  it("leaves Spectral rulesets to the Spectral loader", async () => {
    const files = {
      "/p/spectral.yaml":
        "# mentions vacuum: in a comment\nrules:\n  r:\n    given: $\n    then:\n      function: truthy\n",
    }
    const loaded = await loadRuleset("/p/spectral.yaml", { io: memory(files), catalog })
    expect(loaded).not.toBeInstanceOf(LayeredRuleset)
    expect(Object.keys(loaded.ruleset.rules)).toEqual(["r"])
    await expect(loadRuleset("/p/missing.yaml", { io: memory({}), catalog })).rejects.toThrow("ENOENT")
  })
})

describe("aspec-lint.yaml import", () => {
  it("imports a vacuum ruleset with dialect: vacuum, below the file's own settings", async () => {
    const files = {
      "/p/aspec-lint.yaml": "import: [{ file: vacuum.yaml, dialect: vacuum }]\nrules:\n  info-contact: off\n",
      "/p/vacuum.yaml": "extends: [[spectral:oas, off]]\nrules:\n  info-contact: error\n  info-description: warn\n",
    }
    const options = { io: memory(files), catalog, compat: "auto" } as const
    expect(codes(await loadRuleset("/p/aspec-lint.yaml", { ...options, allowRemote: ["example.com"] }))).toEqual([
      "info-description",
    ])
    expect(codes(await loadRuleset("/p/aspec-lint.yaml", options))).toEqual(["info-description"])
  })
})
