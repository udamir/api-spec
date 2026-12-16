import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { clearRulesetCache, loadRuleset, rulesetKey } from "../../src/linter/cache.ts"

const RULES = "rules:\n  a:\n    on: Api\n    then: { field: info, truthy: true }\n"

let base = ""

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-cache-")))
})

afterAll(() => {
  rmSync(base, { recursive: true, force: true })
})

describe("loadRuleset", () => {
  it("returns the cached ruleset while its files are unchanged", async () => {
    const file = join(base, "aspec-lint.yaml")
    writeFileSync(file, RULES)
    const first = await loadRuleset(file)
    expect(await loadRuleset(file)).toBe(first)
    writeFileSync(file, RULES.replace("a:", "b:"))
    const second = await loadRuleset(file)
    expect(second).not.toBe(first)
    expect(Object.keys(second.ruleset.rules)).toEqual(["b"])
    clearRulesetCache()
    expect(await loadRuleset(file)).not.toBe(second)
  })

  it("keys by the files the ruleset extends too", async () => {
    const parent = join(base, "parent.yaml")
    const child = join(base, "child", "aspec-lint.yaml")
    writeFileSync(parent, RULES)
    mkdirSync(join(base, "child"))
    writeFileSync(child, "extends: ../parent.yaml\n")
    const first = await loadRuleset(child)
    expect(first.files).toEqual([child, parent])
    writeFileSync(parent, RULES.replace("truthy: true", "defined: true"))
    expect(await loadRuleset(child)).not.toBe(first)
  })

  it("does not cache with custom IO", async () => {
    const file = join(base, "io", "aspec-lint.yaml")
    mkdirSync(join(base, "io"))
    writeFileSync(file, RULES)
    const io = { readFile: (path: string) => readFile(path, "utf8") }
    expect(await loadRuleset(file, { io })).not.toBe(await loadRuleset(file, { io }))
  })
})

describe("rulesetKey", () => {
  it("depends on the version and every file's contents", async () => {
    const file = join(base, "key.yaml")
    writeFileSync(file, RULES)
    const key = await rulesetKey([file])
    expect(await rulesetKey([file])).toBe(key)
    expect(await rulesetKey([join(base, "missing.yaml")])).not.toBe(await rulesetKey([]))
  })
})
