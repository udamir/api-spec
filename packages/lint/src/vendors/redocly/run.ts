// The Redocly runner: the package and the configuration loaded once, then each JSON or YAML document linted by Redocly
// itself with the configuration of its `apis` entry; problems Redocly's ignore file marks are flagged, for the linter to drop.

import { getProp } from "../../core/index.ts"
import type { InputKind, PreparedTool, ToolConfig, ToolIO, ToolResult, ToolRunner } from "../contract.ts"
import { toolConfigError, toolErrorResult } from "../errors.ts"
import { ordered } from "../order.ts"
import {
  configFor,
  importRedocly,
  loadRedoclyConfig,
  localResolver,
  REDOCLY_PACKAGES,
  type LoadedRedocly,
} from "./load.ts"
import { redoclyResult } from "./results.ts"

const load = async (config: ToolConfig, _io: ToolIO): Promise<PreparedTool> => {
  const { redocly, versions } = await importRedocly(config.origin, _io)
  let loaded: LoadedRedocly
  try {
    loaded = await loadRedoclyConfig(redocly, config)
  } catch (error) {
    throw toolConfigError(config.file ?? config.origin, "redocly", error)
  }
  return {
    tool: "redocly",
    config,
    files: loaded.files,
    versions,
    claimed: loaded.claimed,
    accepts: (kind: InputKind) => kind === "data",
    lint: async (input) => {
      try {
        const own = configFor(loaded, input.path)
        const problems = await redocly.lintFromString({
          source: input.text,
          ...(input.path === null ? {} : { absoluteRef: input.path }),
          config: own,
          externalRefResolver: localResolver(redocly),
        })
        const results: ToolResult[] = []
        for (const problem of problems) {
          own.addProblemToIgnore(problem)
          const result = redoclyResult(problem, redocly.getLineColLocation)
          results.push(getProp(problem, "ignored") === true ? { ...result, ignoredByTool: true } : result)
        }
        return ordered(results)
      } catch (error) {
        return [toolErrorResult("redocly", input.path, error)]
      }
    },
  }
}

export const redoclyRunner: ToolRunner = {
  id: "redocly",
  packages: REDOCLY_PACKAGES.map((item) => item.name),
  load,
}
