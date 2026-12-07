import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { MessageChannel } from "node:worker_threads"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { initialize, load, resolve } from "../../../src/compat/hook/async-hooks.ts"
import { FACADE_SCHEME, facadeNames, facadeSource, registerFacades } from "../../../src/compat/hook/facades.ts"
import {
  inScope,
  loadHook,
  resolveHook,
  type HookState,
  type Loaded,
  type Resolved,
} from "../../../src/compat/hook/hooks.ts"

const root = mkdtempSync(join(tmpdir(), "fast-lint-hooks-"))
const scope = join(root, "pkg")
mkdirSync(join(scope, "lib"), { recursive: true })
mkdirSync(join(scope, "node_modules", "dep"), { recursive: true })
writeFileSync(join(scope, "ruleset.ts"), 'import type { A } from "a"\nexport default { rules: {} } as const\n')
writeFileSync(join(scope, "lib", "helper.ts"), "export const helper = 1\n")
writeFileSync(join(scope, "lib", "cjs.js"), "module.exports = 1\n")
writeFileSync(join(scope, "lib", "esm.js"), "export default 1\n")
writeFileSync(join(scope, "lib", "types.cts"), "const x: number = 1\nmodule.exports = x\n")
writeFileSync(join(scope, "node_modules", "dep", "index.ts"), "export const x = 1\n")
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const state: HookState = { scopes: new Set([`${scope}/`]), names: { "@stoplight/types": ["DiagnosticSeverity"] } }
const parentURL = pathToFileURL(join(scope, "ruleset.ts")).href
const nextResolve = (specifier: string): Resolved => ({ url: `next:${specifier}` })
const nextLoad = (url: string): Loaded => ({ format: "next", source: url })
const loaded = (file: string): Loaded => loadHook(pathToFileURL(file).href, {}, nextLoad, state)
const asyncNext = (specifier: string): Promise<Resolved> => Promise.resolve({ url: `next:${specifier}` })
const asyncLoad = (url: string): Promise<Loaded> => Promise.resolve({ format: "next", source: url })

describe("resolveHook", () => {
  it("maps Spectral's packages to the facades, except inside Spectral's own packages", () => {
    expect(resolveHook("@stoplight/types", { parentURL }, nextResolve, state)).toEqual({
      url: `${FACADE_SCHEME}@stoplight/types`,
      shortCircuit: true,
    })
    const inside = "file:///x/node_modules/@stoplight/spectral-core/index.js"
    expect(resolveHook("@stoplight/types", { parentURL: inside }, nextResolve, state)).toEqual({
      url: "next:@stoplight/types",
    })
  })

  it("finds the file a bundler finds for a relative import of a scoped module", () => {
    const resolved = (specifier: string, parent = parentURL): string =>
      resolveHook(specifier, { parentURL: parent }, nextResolve, state).url
    expect(resolved("./lib/helper")).toBe(pathToFileURL(join(scope, "lib", "helper.ts")).href)
    expect(resolved("./lib/helper.js")).toBe(pathToFileURL(join(scope, "lib", "helper.ts")).href)
    expect(resolved("./lib/cjs.js")).toBe("next:./lib/cjs.js")
    expect(resolved("./lib/missing")).toBe("next:./lib/missing")
    expect(resolved("lodash")).toBe("next:lodash")
    expect(resolved("./lib/helper", "file:///elsewhere/a.ts")).toBe("next:./lib/helper")
    expect(resolveHook("./lib/helper", {}, nextResolve, state).url).toBe("next:./lib/helper")
    expect(resolved("./lib/helper", "node:fs")).toBe("next:./lib/helper")
  })
})

describe("loadHook", () => {
  it("serves the facades", () => {
    const facade = loadHook(`${FACADE_SCHEME}@stoplight/types`, {}, nextLoad, state)
    expect(facade).toMatchObject({ format: "module", shortCircuit: true })
    expect(facade.source as string).toContain('m0 as "DiagnosticSeverity"')
    expect(loadHook(`${FACADE_SCHEME}@stoplight/other`, {}, nextLoad, state).source as string).toContain("export {  }")
  })

  it("transforms the scope's own TypeScript and ES modules, nothing else", () => {
    expect(loaded(join(scope, "ruleset.ts"))).toMatchObject({ format: "module", shortCircuit: true })
    expect(loaded(join(scope, "lib", "types.cts"))).toMatchObject({ format: "commonjs", shortCircuit: true })
    expect(loaded(join(scope, "lib", "esm.js"))).toMatchObject({ format: "module" })
    expect(loaded(join(scope, "lib", "cjs.js")).format).toBe("next")
    expect(loaded(join(scope, "node_modules", "dep", "index.ts")).format).toBe("next")
    expect(loadHook("node:fs", {}, nextLoad, state).format).toBe("next")
    expect(loaded(join(scope, "data.json")).format).toBe("next")
    expect(inScope(undefined, state)).toBe(false)
  })
})

describe("facades", () => {
  it("registers members and generates their module source", () => {
    registerFacades({ "test-facade": { a: 1, default: 2 } })
    expect(facadeNames()["test-facade"]).toEqual(["a", "default"])
    expect(facadeSource("test-facade", ["a", "default"])).toContain('export { m0 as "a" };')
  })
})

describe("async hooks (module.register)", () => {
  it("receives scopes through the port and defers to Node's hooks", async () => {
    const { port1, port2 } = new MessageChannel()
    initialize({ names: { "@stoplight/types": ["DiagnosticSeverity"] }, port: port2 })
    port1.postMessage(`${scope}/`)
    await new Promise((done) => setTimeout(done, 20))
    expect(await resolve("@stoplight/types", { parentURL }, asyncNext)).toMatchObject({
      url: `${FACADE_SCHEME}@stoplight/types`,
    })
    expect(await resolve("lodash", { parentURL }, asyncNext)).toEqual({ url: "next:lodash" })
    expect(await resolve("./lib/helper", { parentURL }, asyncNext)).toMatchObject({ shortCircuit: true })
    expect(await load(`${FACADE_SCHEME}@stoplight/types`, {}, asyncLoad)).toMatchObject({ format: "module" })
    expect(await load("node:fs", {}, asyncLoad)).toEqual({ format: "next", source: "node:fs" })
    port1.close()
  })
})
