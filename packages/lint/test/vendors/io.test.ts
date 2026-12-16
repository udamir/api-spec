// The process side of the runners: package versions and directories from the installed manifests, child processes,
// and the loading of a tool's packages (missing ones named together, versions outside the tested majors warned once).

import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it, vi } from "vite-plus/test"
import type { ToolIO } from "../../src/vendors/contract.ts"
import { defaultToolIO, loadPackages, versionsOf } from "../../src/vendors/io.ts"
import { notFound } from "./support.ts"

const fakeIO = (overrides: Partial<ToolIO>): ToolIO => ({ ...defaultToolIO, ...overrides })

describe("defaultToolIO", () => {
  it("reads the version and directory of an installed package, nothing of a missing one", async () => {
    expect(await defaultToolIO.packageVersion("graphql")).toMatch(/^\d+\./)
    expect(await defaultToolIO.packageDirectory("graphql")).toMatch(/graphql$/)
    expect(await defaultToolIO.packageVersion("aspec-lint-no-such-package")).toBeUndefined()
    // a module outside any package of that name: the search reaches the root
    const loose = pathToFileURL(join(import.meta.dirname, "loose.js")).href
    expect(await defaultToolIO.packageDirectory(loose)).toBeUndefined()
  })

  it("runs a program with its exit code, and rejects when it cannot start", async () => {
    const run = await defaultToolIO.run(process.execPath, ["-e", "process.stdout.write('x'); process.exit(3)"], ".")
    expect(run).toEqual({ code: 3, stdout: "x", stderr: "" })
    expect(await defaultToolIO.run(process.execPath, ["-e", ""], ".")).toMatchObject({ code: 0 })
    await expect(defaultToolIO.run("aspec-lint-no-such-program", [], ".")).rejects.toMatchObject({ code: "ENOENT" })
  })
})

describe("loadPackages", () => {
  it("names every missing package, and rethrows other import errors", async () => {
    const io = fakeIO({ importPackage: (specifier) => Promise.reject(notFound(specifier)) })
    const packages = [
      { name: "a", majors: [1] },
      { name: "b", specifier: "b/entry", majors: [1] },
    ]
    await expect(loadPackages("spectral", "/x.yaml", packages, io)).rejects.toMatchObject({
      code: "vendor-missing",
      message: '"/x.yaml" uses spectral rules: install a b (pnpm add -D a b)',
    })
    const broken = fakeIO({ importPackage: () => Promise.reject(new Error("boom")) })
    await expect(loadPackages("spectral", "/x.yaml", packages, broken)).rejects.toThrow("boom")
  })

  it("keeps the versions it finds and warns once outside the tested majors", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined)
    const io = fakeIO({
      importPackage: (specifier) => Promise.resolve({ specifier }),
      packageVersion: (name) => Promise.resolve(name === "b" ? undefined : "9.0.0"),
    })
    const packages = [
      { name: "io-test-c", majors: [1] },
      { name: "b", majors: [1] },
    ]
    const loaded = await loadPackages("redocly", "/x.yaml", packages, io)
    expect(loaded).toEqual({
      modules: [{ specifier: "io-test-c" }, { specifier: "b" }],
      versions: { "io-test-c": "9.0.0" },
    })
    await loadPackages("redocly", "/x.yaml", packages, io)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    expect(await versionsOf(["z", "b"], io)).toEqual({ z: "9.0.0" })
  })
})
