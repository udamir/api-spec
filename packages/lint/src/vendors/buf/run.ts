// The buf runner: the program found once, then `buf lint --error-format=json` run once per `buf.yaml` directory (buf
// reads the configuration, its categories and its comment ignores itself); a module gets the results of its own files.

import { dirname } from "node:path"
import type { InputKind, PreparedTool, ToolConfig, ToolInput, ToolIO, ToolResult, ToolRunner } from "../contract.ts"
import { toolErrorResult } from "../errors.ts"
import { ordered } from "../order.ts"
import { BUF_PACKAGE, findBuf, moduleBufConfig, type BufProgram } from "./load.ts"
import { bufResult } from "./results.ts"

/** buf's exit status when it found problems. */
const FOUND = 100

const runIn = async (program: BufProgram, directory: string, io: ToolIO): Promise<ToolResult[]> => {
  const output = await io.run(program.command, [...program.prefix, "lint", "--error-format=json"], directory)
  if (output.code !== 0 && output.code !== FOUND)
    throw new Error(output.stderr.trim() || `buf lint exited with status ${String(output.code)}`)
  return output.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .flatMap((line) => bufResult(line, directory) ?? [])
}

const load = async (config: ToolConfig, io: ToolIO): Promise<PreparedTool> => {
  const program = await findBuf(config.origin, io, dirname(config.file ?? config.origin))
  const runs = new Map<string, Promise<ToolResult[]>>()
  const resultsOf = (directory: string): Promise<ToolResult[]> => {
    let found = runs.get(directory)
    if (found === undefined) runs.set(directory, (found = runIn(program, directory, io)))
    return found
  }
  const configOf = (input: ToolInput): Promise<string | undefined> =>
    config.file === undefined ? moduleBufConfig(input.files ?? [], io) : Promise.resolve(config.file)
  return {
    tool: "buf",
    config,
    files: config.file === undefined ? [] : [config.file],
    versions: { buf: program.version },
    claimed: new Set(),
    accepts: (kind: InputKind) => kind === "proto",
    lint: async (input) => {
      try {
        const file = await configOf(input)
        if (file === undefined) return []
        const own = new Set(input.files ?? [])
        return ordered((await resultsOf(dirname(file))).filter((result) => own.has(result.source ?? "")))
      } catch (error) {
        return [toolErrorResult("buf", input.path, error)]
      }
    },
  }
}

export const bufRunner: ToolRunner = { id: "buf", packages: ["buf", BUF_PACKAGE], load }
