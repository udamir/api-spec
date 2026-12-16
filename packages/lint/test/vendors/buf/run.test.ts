import { execFileSync } from "node:child_process"
import { describe, expect, it } from "vite-plus/test"
import { moduleConfigOf, prepareTools, type ToolIO } from "../../../src/vendors/index.ts"
import { fixture, installed } from "../support.ts"

const config = fixture("buf", "buf.yaml")
const proto = fixture("buf", "acme", "v1", "greeter.proto")

const onPath = (): boolean => {
  try {
    execFileSync("buf", ["--version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

const available = onPath() || installed("@bufbuild/buf/package.json")

const unlisted = { kind: "proto" as const, path: null, text: "", cwd: fixture("buf") }
const input = { ...unlisted, files: [proto] }

describe.skipIf(!available)("buf runner", () => {
  it("runs buf lint on the module of a buf.yaml with a lint section and maps the results", async () => {
    expect(await moduleConfigOf([proto])).toBe(config)
    const tools = await prepareTools([{ tool: "buf", origin: config, file: config }])
    const results = await tools.lint(input)
    expect(results).toEqual([
      {
        code: "MESSAGE_PASCAL_CASE",
        message: 'Message name "hello_request" should be PascalCase, such as "HelloRequest".',
        path: [],
        severity: 0,
        source: proto,
        range: { start: { line: 4, character: 8 }, end: { line: 4, character: 21 } },
        tool: "buf",
      },
    ])
    expect(Object.keys(tools.tools[0]?.versions ?? {})).toEqual(["buf"])
    expect(tools.tools[0]?.accepts("proto")).toBe(true)
  })

  it("finds the configuration of each module when none is given", async () => {
    const tools = await prepareTools([{ tool: "buf", origin: config }])
    expect((await tools.lint(input)).map((result) => result.code)).toEqual(["MESSAGE_PASCAL_CASE"])
    expect(await tools.lint({ ...input, files: [] })).toEqual([])
    expect(await tools.lint({ ...input, files: [fixture("spectral", "api.yaml")] })).toEqual([])
  })
})

/** Process access without buf on `PATH` or in `node_modules`, with `overrides`. */
const io = (overrides: Partial<ToolIO>): Partial<ToolIO> => ({
  run: () => Promise.reject(Object.assign(new Error("spawn buf ENOENT"), { code: "ENOENT" })),
  packageDirectory: () => Promise.resolve(undefined),
  ...overrides,
})

describe("buf runner without the program", () => {
  it("fails with vendor-missing naming buf and its package", async () => {
    await expect(prepareTools([{ tool: "buf", origin: config, file: config }], io({}))).rejects.toMatchObject({
      code: "vendor-missing",
      message: `"${config}" uses buf rules: install buf @bufbuild/buf (pnpm add -D buf @bufbuild/buf)`,
    })
  })

  it("uses the package's program when buf is not on PATH, and reports a failing run as a tool-error", async () => {
    const calls: string[][] = []
    const tools = await prepareTools(
      [{ tool: "buf", origin: config, file: config }],
      io({
        packageDirectory: () => Promise.resolve("/pkg"),
        readFile: (file) =>
          file === "/pkg/package.json"
            ? Promise.resolve(JSON.stringify({ bin: { buf: "bin/buf" } }))
            : Promise.reject(new Error("no")),
        run: (command, args) => {
          calls.push([command, ...args])
          if (command === "buf") return Promise.reject(new Error("ENOENT"))
          return Promise.resolve(
            args.includes("--version")
              ? { code: 0, stdout: "1.76.0\n", stderr: "" }
              : { code: 1, stdout: "", stderr: "Failure: broken" },
          )
        },
      }),
    )
    expect(tools.tools[0]?.versions).toEqual({ buf: "1.76.0" })
    expect(await tools.lint(input)).toEqual([
      expect.objectContaining({ code: "tool-error", message: "buf failed: Failure: broken" }),
    ])
    expect(calls.at(-1)).toEqual([process.execPath, "/pkg/bin/buf", "lint", "--error-format=json"])
  })
})

describe("buf runner with a stand-in program", () => {
  const version = { code: 0, stdout: "", stderr: "1.0.0 extra\n" }

  it("takes the version from stderr, a string bin, and refuses programs that fail to report one", async () => {
    const fromBin = (bin: unknown, run: ToolIO["run"]) =>
      prepareTools(
        [{ tool: "buf", origin: config, file: config }],
        io({
          packageDirectory: () => Promise.resolve("/pkg"),
          readFile: () => Promise.resolve(JSON.stringify({ bin })),
          run,
        }),
      )
    const found = await prepareTools(
      [{ tool: "buf", origin: config, file: config }],
      io({ run: () => Promise.resolve(version) }),
    )
    expect(found.tools[0]?.versions).toEqual({ buf: "1.0.0" })
    const packaged = await fromBin("bin/buf", (command) =>
      command === "buf" ? Promise.resolve({ code: 1, stdout: "", stderr: "" }) : Promise.resolve(version),
    )
    expect(packaged.tools[0]?.versions).toEqual({ buf: "1.0.0" })
    const missing = { code: "vendor-missing" }
    await expect(fromBin({}, () => Promise.reject(new Error("ENOENT")))).rejects.toMatchObject(missing)
    await expect(fromBin("bin/buf", () => Promise.resolve({ code: 2, stdout: "", stderr: "" }))).rejects.toMatchObject(
      missing,
    )
    await expect(fromBin("bin/buf", () => Promise.reject(new Error("ENOENT")))).rejects.toMatchObject(missing)
  })

  it("keeps the problems of the module's own files and skips lines that are not problems", async () => {
    const lines = [
      JSON.stringify({ path: "acme/v1/greeter.proto", type: "A", message: "m", start_line: 2, start_column: 3 }),
      JSON.stringify({ path: "other.proto", type: "B", message: "m" }),
      JSON.stringify({ type: "C", message: "m" }),
      JSON.stringify({ path: "acme/v1/greeter.proto", message: "no type" }),
      "not json",
      "",
    ]
    let status = 100
    const tools = await prepareTools(
      [{ tool: "buf", origin: config, file: config }],
      io({
        run: (_command, args) =>
          Promise.resolve(
            args.includes("--version") ? version : { code: status, stdout: lines.join("\n"), stderr: "" },
          ),
      }),
    )
    expect(await tools.lint(input)).toEqual([
      {
        code: "A",
        message: "m",
        path: [],
        severity: 0,
        source: proto,
        range: { start: { line: 1, character: 2 }, end: { line: 0, character: 0 } },
        tool: "buf",
      },
    ])
    expect(await tools.lint(unlisted)).toEqual([])
    status = 3
    const again = await prepareTools(
      [{ tool: "buf", origin: config, file: config }],
      io({
        run: (_command, args) =>
          Promise.resolve(args.includes("--version") ? version : { code: status, stdout: "", stderr: "" }),
      }),
    )
    expect(await again.lint(input)).toEqual([
      expect.objectContaining({ code: "tool-error", message: "buf failed: buf lint exited with status 3" }),
    ])
  })

  it("finds a buf.yaml whose lint section is in one of its modules, and none without one", async () => {
    const files: Record<string, string> = {
      "/m/buf.yaml": "version: v2\nmodules:\n  - path: a\n    lint: { use: [STANDARD] }\n",
      "/n/buf.yaml": "version: v2\nmodules: [{ path: a }]\n",
    }
    const reader = (file: string) =>
      file in files ? Promise.resolve(files[file] ?? "") : Promise.reject(new Error("ENOENT"))
    const tools = await prepareTools(
      [{ tool: "buf", origin: "/m/aspec-lint.yaml" }],
      io({
        readFile: reader,
        run: (_command, args) =>
          Promise.resolve(args.includes("--version") ? version : { code: 0, stdout: "", stderr: "" }),
      }),
    )
    expect(await tools.lint({ ...input, files: ["/m/a/x.proto"] })).toEqual([])
    expect(await tools.lint({ ...input, files: ["/n/a/x.proto"] })).toEqual([])
    expect(await tools.lint(unlisted)).toEqual([])
  })
})
