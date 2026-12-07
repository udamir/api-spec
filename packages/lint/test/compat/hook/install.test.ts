import { afterEach, describe, expect, it, vi } from "vite-plus/test"

afterEach(() => {
  vi.doUnmock("node:module")
  vi.resetModules()
})

const mockModule = (members: Record<string, unknown>): void => {
  vi.doMock("node:module", async (original) => ({ ...(await original<Record<string, unknown>>()), ...members }))
}

describe("installSpectralHooks", () => {
  it("uses module.registerHooks once, and adds scopes", async () => {
    const registerHooks = vi.fn()
    mockModule({ registerHooks, register: vi.fn() })
    const { addHookScope, installSpectralHooks } = await import("../../../src/compat/hook/install.ts")
    expect(() => {
      addHookScope("/x")
    }).toThrow("installSpectralHooks() first")
    installSpectralHooks({ "@stoplight/types": { a: 1 } })
    installSpectralHooks({ "@stoplight/types": { a: 1 } })
    expect(registerHooks).toHaveBeenCalledTimes(1)
    const hooks = registerHooks.mock.calls[0]?.[0] as {
      resolve: (s: string, c: unknown, n: (s: string) => unknown) => unknown
      load: (u: string, c: unknown, n: (u: string) => unknown) => unknown
    }
    expect(hooks.resolve("@stoplight/types", {}, () => undefined)).toMatchObject({ shortCircuit: true })
    expect(hooks.load("node:fs", {}, (url) => ({ format: url }))).toEqual({ format: "node:fs" })
    addHookScope("/x/")
    addHookScope("/x")
  })

  it("falls back to module.register, sending scopes to the loader thread", async () => {
    const register = vi.fn()
    mockModule({ registerHooks: vi.fn(), register })
    const { addHookScope, installSpectralHooks, asyncHooksURL } = await import("../../../src/compat/hook/install.ts")
    installSpectralHooks({}, { api: "register" })
    expect(register).toHaveBeenCalledTimes(1)
    expect(register.mock.calls[0]?.[0]).toBe(asyncHooksURL())
    expect(asyncHooksURL()).toMatch(/\/hook\/async-hooks\.ts$/)
    expect(asyncHooksURL("file:///p/dist/chunk-1.mjs")).toBe("file:///p/dist/async-hooks.mjs")
    addHookScope("/y")
    const port = (register.mock.calls[0]![2] as { data: { port: { close(): void } } }).data.port
    port.close()
  })

  it("fails without module hooks", async () => {
    mockModule({ registerHooks: undefined, register: undefined })
    const { installSpectralHooks } = await import("../../../src/compat/hook/install.ts")
    expect(() => {
      installSpectralHooks({})
    }).toThrow("This Node.js version has no module hooks")
  })
})

describe("stripTypes without Node's type stripping", () => {
  it("explains that this Node.js version cannot strip types", async () => {
    mockModule({ stripTypeScriptTypes: undefined })
    const { stripTypes } = await import("../../../src/compat/hook/transform.ts")
    expect(() => stripTypes("const x: number = 1")).toThrow("This Node.js version cannot strip TypeScript types")
  })
})
