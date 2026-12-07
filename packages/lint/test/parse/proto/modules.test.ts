import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import {
  ancestors,
  isInside,
  listProtoFiles,
  memoryProtoIO,
  nodeProtoIO,
  relativePosix,
} from "../../../src/parse/proto/io.ts"
import { findProtoModules, packageRoot } from "../../../src/parse/proto/modules.ts"

const proto = (pkg?: string): string => `syntax = "proto3";\n${pkg === undefined ? "" : `package ${pkg};\n`}`

describe("proto IO", () => {
  it("serves files and directories from memory", async () => {
    const io = memoryProtoIO({
      "/r/a/x.proto": "x",
      "/r/b.proto": "b",
      "/r/.hidden/h.proto": "h",
      "/r/node_modules/n.proto": "n",
      "/r/c.txt": "c",
    })
    expect(await io.readFile("/r/a/../b.proto")).toBe("b")
    await expect(io.readFile("/r/none")).rejects.toThrow("ENOENT")
    expect(await io.readDir("/r")).toEqual([
      { name: "a", directory: true },
      { name: "b.proto", directory: false },
      { name: ".hidden", directory: true },
      { name: "node_modules", directory: true },
      { name: "c.txt", directory: false },
    ])
    await expect(io.readDir("/r/b.proto")).rejects.toThrow("ENOENT")
    await expect(io.readDir("/elsewhere")).rejects.toThrow("ENOENT")
    expect(await listProtoFiles(io, "/r")).toEqual(["/r/a/x.proto", "/r/b.proto"])
  })

  it("reads the file system", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fast-lint-proto-"))
    try {
      mkdirSync(join(dir, "sub"))
      writeFileSync(join(dir, "sub", "a.proto"), "a")
      expect(await nodeProtoIO.readFile(join(dir, "sub", "a.proto"))).toBe("a")
      expect(await nodeProtoIO.readDir(dir)).toEqual([{ name: "sub", directory: true }])
    } finally {
      rmSync(dir, { recursive: true })
    }
  })

  it("walks paths", () => {
    expect(ancestors("/a/b")).toEqual(["/a/b", "/a", "/"])
    expect(isInside("/a/b/c", "/a")).toBe(true)
    expect(isInside("/a", "/a")).toBe(true)
    expect(isInside("/ab", "/a")).toBe(false)
    expect(relativePosix("/a", "/a/b/c.proto")).toBe("b/c.proto")
  })
})

describe("package roots", () => {
  it("puts the root above the package path, else at the file's directory", () => {
    expect(packageRoot("/r/shop/v1/pet.proto", proto("shop.v1"))).toBe("/r")
    expect(packageRoot("shop/v1/pet.proto", proto("shop.v1"))).toBe(".")
    expect(packageRoot("/r/x/pet.proto", proto("shop.v1"))).toBe("/r/x")
    expect(packageRoot("/r/x/pet.proto", proto())).toBe("/r/x")
  })
})

describe("findProtoModules", () => {
  it("makes one package-rooted module of a directory without buf configuration", async () => {
    const io = memoryProtoIO({
      "/p/orders/orders.proto": proto(),
      "/p/shop/v1/pets.proto": proto("shop.v1"),
      "/p/shop/v1/common.proto": proto("shop.v1"),
    })
    expect(await findProtoModules("/p", io)).toEqual([
      {
        directory: "/p",
        roots: ["/p", "/p/orders"],
        files: ["/p/orders/orders.proto", "/p/shop/v1/common.proto", "/p/shop/v1/pets.proto"],
        importPaths: ["/p"],
      },
    ])
  })

  it("groups loose files into one module in their common directory", async () => {
    const io = memoryProtoIO({
      "/p/a/x/one.proto": proto("x"),
      "/p/b/two.proto": proto(),
      "/p/a/x/three.proto": proto("x"),
    })
    const [module] = await findProtoModules(["/p/a/x/one.proto", "/p/b/two.proto", "/p/a/x/three.proto"], io)
    expect(module).toEqual({
      directory: "/p",
      roots: ["/p/a", "/p/b"],
      files: ["/p/a/x/one.proto", "/p/a/x/three.proto", "/p/b/two.proto"],
      importPaths: ["/p"],
    })
    expect((await findProtoModules(["/p/b/two.proto"], io))[0]?.directory).toBe("/p/b")
    expect((await findProtoModules(["/p/missing.proto"], io))[0]?.roots).toEqual(["/p"])
  })

  it("uses the nearest buf.yaml, also for an input below it, with excludes", async () => {
    const io = memoryProtoIO({
      "/m/buf.yaml": "version: v1\nbuild:\n  excludes: [vendor]\nlint:\n  allow_comment_ignores: true\n",
      "/m/a/v1/a.proto": proto("a.v1"),
      "/m/b/v1/b.proto": proto("b.v1"),
      "/m/vendor/v.proto": proto(),
    })
    const [module] = await findProtoModules("/m", io)
    expect(module).toEqual({
      directory: "/m",
      roots: ["/m"],
      files: ["/m/a/v1/a.proto", "/m/b/v1/b.proto"],
      importPaths: [],
      config: "/m/buf.yaml",
      lint: { version: "v1", allowCommentIgnores: true },
    })
    expect((await findProtoModules("/m/a", io))[0]?.files).toEqual(["/m/a/v1/a.proto"])
    expect((await findProtoModules(["/m/b/v1/b.proto", "/m/a/v1/a.proto"], io))[0]?.files).toEqual([
      "/m/a/v1/a.proto",
      "/m/b/v1/b.proto",
    ])
  })

  it("reads a buf.work.yaml workspace: one module per directory, the others searched for imports", async () => {
    const io = memoryProtoIO({
      "/w/buf.work.yaml": "version: v1\ndirectories: [api, deps]\n",
      "/w/api/buf.yaml": "version: v1\nlint:\n  use: [BASIC]\n",
      "/w/api/a/v1/a.proto": proto("a.v1"),
      "/w/deps/d/v1/d.proto": proto("d.v1"),
    })
    const modules = await findProtoModules("/w", io)
    expect(modules.map((module) => [module.directory, module.importPaths, module.lint?.use])).toEqual([
      ["/w/api", ["/w/deps"], ["BASIC"]],
      ["/w/deps", ["/w/api"], undefined],
    ])
    expect((await findProtoModules("/w/api/a", io)).map((module) => module.directory)).toEqual(["/w/api"])
  })

  it("ignores a buf.work.yaml that does not list the module, and reads v2 modules", async () => {
    const io = memoryProtoIO({
      "/x/buf.work.yaml": "version: v1\ndirectories: [other]\n",
      "/x/v2/buf.yaml": "version: v2\nmodules:\n  - path: one\n  - path: two\n  - path: empty\n",
      "/x/v2/one/o.proto": proto(),
      "/x/v2/two/t.proto": proto(),
      "/x/v2/README.md": "",
    })
    const modules = await findProtoModules("/x/v2", io)
    expect(modules.map((module) => [module.directory, module.files, module.importPaths, module.config])).toEqual([
      ["/x/v2/empty", [], ["/x/v2/one", "/x/v2/two"], "/x/v2/buf.yaml"],
      ["/x/v2/one", ["/x/v2/one/o.proto"], ["/x/v2/two", "/x/v2/empty"], "/x/v2/buf.yaml"],
      ["/x/v2/two", ["/x/v2/two/t.proto"], ["/x/v2/one", "/x/v2/empty"], "/x/v2/buf.yaml"],
    ])
    expect((await findProtoModules("/x/v2/one/o.proto", io)).map((module) => module.directory)).toEqual(["/x/v2/one"])
    expect(await findProtoModules("/x/v2/loose.proto", io)).toEqual([])
  })
})
