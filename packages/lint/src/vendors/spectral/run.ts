// The Spectral runner: Spectral's packages and the configuration loaded once, then each JSON or YAML document parsed,
// resolved and linted by Spectral itself (local references only). JSON documents parse as YAML, as Spectral's command
// line parses them.

import type { InputKind, PreparedTool, ToolConfig, ToolInput, ToolIO, ToolResult, ToolRunner } from "../contract.ts"
import { toolConfigError, toolErrorResult } from "../errors.ts"
import { ordered } from "../order.ts"
import { importSpectral, loadSpectralRuleset, localResolver, SPECTRAL_PACKAGES, type SpectralModules } from "./load.ts"
import { spectralResult } from "./results.ts"

const lintOne = async (
  spectral: SpectralModules,
  ruleset: Parameters<InstanceType<SpectralModules["Spectral"]>["setRuleset"]>[0],
  input: ToolInput,
): Promise<ToolResult[]> => {
  const runner = new spectral.Spectral({ resolver: localResolver(spectral) })
  runner.setRuleset(ruleset)
  const document =
    input.path === null
      ? new spectral.Document(input.text, spectral.Yaml)
      : new spectral.Document(input.text, spectral.Yaml, input.path)
  const diagnostics = await runner.run(document, { ignoreUnknownFormat: input.ignoreUnknownFormat === true })
  return diagnostics.map(spectralResult)
}

const load = async (config: ToolConfig, io: ToolIO): Promise<PreparedTool> => {
  const { spectral, versions } = await importSpectral(config.origin, io)
  let loaded
  try {
    loaded = await loadSpectralRuleset(spectral, config, io)
  } catch (error) {
    throw toolConfigError(config.file ?? config.origin, "spectral", error)
  }
  const { ruleset, files, claimed } = loaded
  return {
    tool: "spectral",
    config,
    files,
    versions,
    claimed,
    accepts: (kind: InputKind) => kind === "data",
    lint: async (input) => {
      try {
        return ordered(await lintOne(spectral, ruleset, input))
      } catch (error) {
        return [toolErrorResult("spectral", input.path, error)]
      }
    },
  }
}

export const spectralRunner: ToolRunner = {
  id: "spectral",
  packages: SPECTRAL_PACKAGES.map((item) => item.name),
  load,
}
