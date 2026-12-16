// Finds the buf program (on `PATH`, else the one the `@bufbuild/buf` package installs) and the `buf.yaml` of a
// protobuf module: the nearest one above the module's files, used only when it has a lint section (top-level, or in
// one of its modules).

import { dirname, join } from "node:path"
import { getProp, isPlainObject, isString } from "../../core/index.ts"
import { parseYaml } from "../../parse/index.ts"
import type { ToolIO } from "../contract.ts"
import { toolMissing } from "../errors.ts"

export const BUF_PACKAGE = "@bufbuild/buf"
const CONFIG = "buf.yaml"

/** How to start buf: the program and the arguments before buf's own. */
export interface BufProgram {
  readonly command: string
  readonly prefix: readonly string[]
  readonly version: string
}

const versionOf = (output: string): string => output.trim().split(/\s+/).slice(0, 1).join("")

/** The program on `PATH`; undefined when there is none. */
const onPath = async (io: ToolIO, cwd: string): Promise<BufProgram | undefined> => {
  try {
    const output = await io.run("buf", ["--version"], cwd)
    return output.code === 0
      ? { command: "buf", prefix: [], version: versionOf(output.stdout || output.stderr) }
      : undefined
  } catch {
    return undefined
  }
}

/** The program the npm package installs, run with this Node; undefined when the package is absent. */
const fromPackage = async (io: ToolIO, cwd: string): Promise<BufProgram | undefined> => {
  const directory = await io.packageDirectory(BUF_PACKAGE)
  if (directory === undefined) return undefined
  const bin = getProp(JSON.parse(await io.readFile(join(directory, "package.json"))), "bin")
  const entry = isString(bin) ? bin : getProp(bin, "buf")
  if (!isString(entry)) return undefined
  const prefix = [join(directory, entry)]
  try {
    const output = await io.run(process.execPath, [...prefix, "--version"], cwd)
    return output.code === 0
      ? { command: process.execPath, prefix, version: versionOf(output.stdout || output.stderr) }
      : undefined
  } catch {
    return undefined
  }
}

/** The buf program; rejects with `vendor-missing` naming `buf` and its package when neither is installed. */
export const findBuf = async (origin: string, io: ToolIO, cwd: string): Promise<BufProgram> => {
  const program = (await onPath(io, cwd)) ?? (await fromPackage(io, cwd))
  if (program === undefined) throw toolMissing(origin, "buf", ["buf", BUF_PACKAGE])
  return program
}

/** True for a `buf.yaml` with a lint section. */
const hasLintSection = (data: unknown): boolean => {
  if (isPlainObject(getProp(data, "lint"))) return true
  const modules = getProp(data, "modules")
  return Array.isArray(modules) && modules.some((module) => isPlainObject(getProp(module, "lint")))
}

/**
 * The `buf.yaml` nearest above `file` when it has a lint section; undefined when there is none, or when the nearest one
 * has no lint section.
 */
const bufConfigOf = async (file: string, io: ToolIO): Promise<string | undefined> => {
  for (let directory = dirname(file); ; directory = dirname(directory)) {
    const candidate = join(directory, CONFIG)
    let text: string | undefined
    try {
      text = await io.readFile(candidate)
    } catch {
      text = undefined
    }
    if (text !== undefined) return hasLintSection(parseYaml(text, candidate).data) ? candidate : undefined
    if (dirname(directory) === directory) return undefined
  }
}

/** The `buf.yaml` with a lint section of the module of `files` (found from its first file); undefined without one. */
export const moduleBufConfig = (files: readonly string[], io: ToolIO): Promise<string | undefined> => {
  const [first] = files
  return first === undefined ? Promise.resolve(undefined) : bufConfigOf(first, io)
}
