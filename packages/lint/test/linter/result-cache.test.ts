import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test"
import { sha256 } from "../../src/linter/fingerprint.ts"
import { ResultStore, resultsDirectory, type CacheKeys, type Run } from "../../src/linter/result-cache.ts"
import { VERSION } from "../../src/linter/version.ts"

const base = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-store-")))
const directory = join(base, "results")
const keys: CacheKeys = { environment: "env", ruleset: "builtin spectral:oas", options: "[]" }
const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }
const run: Run = {
  results: [{ code: "c", message: "m", path: ["info"], severity: 0, source: "/x", range, pointer: "/info" }],
  rules: [{ name: "c", description: undefined, documentationUrl: undefined, severity: 0, enabled: true }],
}

const write = (name: string, text: string): string => {
  const file = join(base, name)
  writeFileSync(file, text)
  return file
}

beforeEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

const stored = async (store: ResultStore, file: string, trace = new Map<string, string | undefined>()) => {
  const probe = await store.probe(file)
  if (probe === undefined) throw new Error("unreadable")
  await store.write(probe, trace, run)
  return probe
}

describe("ResultStore", () => {
  it("keeps entries per version", () => {
    expect(resultsDirectory("/c")).toBe(join("/c", VERSION, "results"))
  })

  it("probes readable documents only", async () => {
    const store = new ResultStore(directory, keys, "utf8")
    expect(await store.probe(join(base, "none.yaml"))).toBeUndefined()
    const probe = await store.probe(write("a.yaml", "a: 1\n"))
    expect(probe).toMatchObject({ text: "a: 1\n", hash: sha256("a: 1\n") })
    if (probe !== undefined) expect(await store.read(probe)).toBeUndefined()
    expect(store.keys).toBe(keys)
  })

  it("reads back what it wrote while the entry and its trace hold", async () => {
    const store = new ResultStore(directory, keys, "utf8")
    const entry = write("b.yaml", "b: 1\n")
    const dep = write("b-dep.yaml", "x: 1\n")
    const missing = join(base, "b-missing.yaml")
    const probe = await stored(
      store,
      entry,
      new Map([
        [dep, sha256("x: 1\n")],
        [missing, undefined],
      ]),
    )
    expect(readdirSync(directory)).toEqual([probe.slot])
    expect(await store.read(probe)).toEqual(run)
    writeFileSync(dep, "x: 2\n")
    expect(await store.read(probe)).toBeUndefined()
    writeFileSync(dep, "x: 1\n")
    expect(await store.read(probe)).toEqual(run)
    writeFileSync(missing, "")
    expect(await store.read(probe)).toBeUndefined()
    rmSync(missing)
    rmSync(dep)
    expect(await store.read(probe)).toBeUndefined()
  })

  it("ignores entries of another document text, slot, environment or schema", async () => {
    const store = new ResultStore(directory, keys, "utf8")
    const probe = await stored(store, write("c.yaml", "c: 1\n"))
    expect(await store.read({ ...probe, hash: sha256("c: 2\n") })).toBeUndefined()
    const other = new ResultStore(directory, { ...keys, environment: "other" }, "utf8")
    expect(await other.read(probe)).toBeUndefined()
    const text = readFileSync(join(directory, probe.slot), "utf8")
    const moved = { ...probe, slot: "moved" }
    writeFileSync(join(directory, "moved"), text)
    expect(await store.read(moved)).toBeUndefined()
    writeFileSync(join(directory, probe.slot), text.replace('"aspec-lint-results/1"', '"aspec-lint-results/0"'))
    expect(await store.read(probe)).toBeUndefined()
  })

  it("ignores corrupt entries", async () => {
    const store = new ResultStore(directory, keys, "utf8")
    const probe = await stored(store, write("d.yaml", "d: 1\n"))
    const file = join(directory, probe.slot)
    const good = readFileSync(file, "utf8")
    const [header = "", body = ""] = good.split("\n")
    const reheader = (newBody: string): string => header.replace(sha256(body), sha256(newBody))
    const corrupt = [
      "",
      good.slice(0, good.length - 3),
      header,
      `{${header}\n${body}`,
      `${header.replace('"slot"', '"slat"')}\n${body}`,
      `${header.replace('"read":[]', '"read":[1]')}\n${body}`,
      `${header.replace('"read":[]', '"read":{}')}\n${body}`,
      `${reheader("{")}\n{`,
      `${reheader('{"results":[{"code":1}],"rules":[]}')}\n{"results":[{"code":1}],"rules":[]}`,
      `${reheader('{"results":[],"rules":{}}')}\n{"results":[],"rules":{}}`,
    ]
    for (const text of corrupt) {
      writeFileSync(file, text)
      expect(await store.read(probe)).toBeUndefined()
    }
    writeFileSync(file, `${reheader('{"results":[],"rules":[]}')}\n{"results":[],"rules":[]}`)
    expect(await store.read(probe)).toEqual({ results: [], rules: [] })
  })

  it("stores nothing for remote documents and ignores write failures", async () => {
    const store = new ResultStore(directory, keys, "utf8")
    const entry = write("e.yaml", "e: 1\n")
    await stored(store, entry, new Map([["https://example.com/a.yaml", sha256("")]]))
    expect(() => readdirSync(directory)).toThrow()
    mkdirSync(base, { recursive: true })
    writeFileSync(directory, "not a directory")
    await stored(store, entry)
    expect(readFileSync(directory, "utf8")).toBe("not a directory")
    rmSync(directory)
    const blocked = new ResultStore(directory, keys, "utf8")
    const probe = await blocked.probe(entry)
    if (probe === undefined) throw new Error("unreadable")
    mkdirSync(join(directory, probe.slot), { recursive: true })
    await blocked.write(probe, new Map(), run)
    expect(readdirSync(directory)).toEqual([probe.slot])
  })
})
