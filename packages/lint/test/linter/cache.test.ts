import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test"
import { clearRulesetCache, loadRuleset, rulesetKey } from "../../src/linter/cache.ts"

const RULES = "rules:\n  a:\n    given: $\n    then:\n      function: truthy\n"

let base = ""
let server: Server | undefined
let origin = ""

beforeAll(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "fast-lint-cache-")))
  server = createServer((_request, response) => response.end(RULES))
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve))
  origin = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

afterAll(() => {
  server?.close()
  rmSync(base, { recursive: true, force: true })
})

describe("loadRuleset", () => {
  it("returns the cached ruleset while its files are unchanged", async () => {
    const file = join(base, "a.yaml")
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
    const child = join(base, "child.yaml")
    writeFileSync(parent, RULES)
    writeFileSync(child, "extends: ./parent.yaml\n")
    const first = await loadRuleset(child)
    expect(first.files).toEqual([child, parent])
    writeFileSync(parent, RULES.replace("truthy", "falsy"))
    expect(await loadRuleset(child)).not.toBe(first)
  })

  it("does not cache with custom IO or remote files", async () => {
    const file = join(base, "io.yaml")
    writeFileSync(file, RULES)
    const io = { readFile: (path: string) => readFile(path, "utf8") }
    expect(await loadRuleset(file, { io })).not.toBe(await loadRuleset(file, { io }))
    const url = `http://${origin}/rules.yaml`
    const remote = await loadRuleset(url, { allowRemote: [origin] })
    expect(remote.source).toBe(url)
    expect(await loadRuleset(url, { allowRemote: [origin] })).not.toBe(remote)
  })
})

describe("rulesetKey", () => {
  it("depends on the version, the options and every file's contents", async () => {
    const file = join(base, "key.yaml")
    writeFileSync(file, RULES)
    const key = await rulesetKey([file], {})
    expect(await rulesetKey([file], {})).toBe(key)
    expect(await rulesetKey([file], { allowRemote: true })).not.toBe(key)
    expect(await rulesetKey([file], { ignoreRuleProperties: ["x"] })).not.toBe(key)
    expect(await rulesetKey([join(base, "missing.yaml")], {})).not.toBe(await rulesetKey([], {}))
  })
})
