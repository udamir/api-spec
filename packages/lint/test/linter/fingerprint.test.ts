import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { LoadedRuleset } from "../../src/config/index.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { asLoaded } from "../../src/linter/builtin.ts"
import { loadRuleset, rulesetModules } from "../../src/linter/cache.ts"
import { codeIdentity, environmentKey, optionsKey, rulesetFingerprint } from "../../src/linter/fingerprint.ts"
import type { Choice } from "../../src/linter/select.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-fingerprint-")))

const write = (name: string, text: string): string => {
  const file = join(base, name)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

afterAll(() => rmSync(base, { recursive: true, force: true }))

const RULES = "rules:\n  a:\n    on: Api\n    then: { field: info, truthy: true }\n"
const CODE_RULES = "rules:\n  b: { module: ./rules.js, severity: error }\n"

const loaded = (value: LoadedRuleset): Choice => ({ kind: "loaded", loaded: value })

describe("environment and options", () => {
  it("names a build by its version and a run from source by the process", () => {
    expect(codeIdentity("file:///x/fingerprint.mjs")).toBe("dist")
    const source = codeIdentity("file:///x/fingerprint.ts")
    expect(source).toMatch(/^source /)
    expect(codeIdentity("file:///x/fingerprint.ts")).not.toBe(source)
    expect(environmentKey()).toBe(environmentKey())
  })

  it("keys every option that changes results", () => {
    const keys = [
      {},
      { cwd: "/elsewhere" },
      { encoding: "latin1" as const },
      { ignoreUnknownFormat: true },
      { root: "/r" },
      { allowRemote: ["h"] },
      { references: "ignore" as const },
      { discover: false },
      { defaults: false },
    ].map(optionsKey)
    expect(new Set(keys).size).toBe(keys.length)
    expect(optionsKey({ signal: new AbortController().signal, workers: 2 })).toBe(optionsKey({}))
  })
})

describe("rulesetFingerprint", () => {
  it("names built-in rulesets and the defaults", async () => {
    expect(await rulesetFingerprint({ ruleset: "spectral:oas" }, undefined)).toBe("builtin spectral:oas")
    expect(await rulesetFingerprint({}, undefined)).toBe("defaults")
    expect(await rulesetFingerprint({ defaults: false }, undefined)).toBeUndefined()
  })

  it("does not fingerprint code it cannot see", async () => {
    const ruleset = (await loadRuleset(write("plain/aspec-lint.yaml", RULES))).ruleset
    expect(await rulesetFingerprint({ ruleset: asLoaded(ruleset) }, undefined)).toBeUndefined()
    const choice = loaded(await loadRuleset(join(base, "plain/aspec-lint.yaml")))
    expect(await rulesetFingerprint({ loader: { io: {} } }, choice)).toBeUndefined()
    expect(rulesetModules(asLoaded(ruleset))).toEqual([])
    const remote = { ...asLoaded(ruleset), files: ["https://example.com/r.yaml"] }
    expect(await rulesetFingerprint({}, loaded(remote))).toBeUndefined()
  })

  it("covers the contents of every ruleset file", async () => {
    const file = write("files/aspec-lint.yaml", RULES)
    const first = await rulesetFingerprint({ ruleset: file }, loaded(await loadRuleset(file)))
    expect(first).toMatch(/^files /)
    expect(await rulesetFingerprint({ ruleset: file }, loaded(await loadRuleset(file)))).toBe(first)
    write("files/aspec-lint.yaml", RULES.replace("truthy: true", "defined: true"))
    expect(await rulesetFingerprint({ ruleset: file }, loaded(await loadRuleset(file)))).not.toBe(first)
  })

  it("covers rule modules and the modules they import", async () => {
    write(
      "code/rules.js",
      "const helper = require('./helper.js')\nmodule.exports = [{ id: 'b', severity: 'warn', visit: () => helper() }]\n",
    )
    write("code/helper.js", "module.exports = () => undefined\n")
    const file = write("code/aspec-lint.yaml", CODE_RULES)
    const choice = loaded(await loadRuleset(file))
    const first = await rulesetFingerprint({}, choice)
    expect(await rulesetFingerprint({}, choice)).toBe(first)
    write("code/helper.js", "module.exports = () => 'changed'\n")
    expect(await rulesetFingerprint({}, choice)).not.toBe(first)
    rmSync(join(base, "code/helper.js"))
    expect(await rulesetFingerprint({}, choice)).not.toBe(first)
  })
})
