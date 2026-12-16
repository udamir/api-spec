// Public API of src/vendors: the runners of the tools a configuration can run besides the native rules, by tool id;
// the loading of a configuration's tools (each once per process or worker), their results for one document, and the
// key of what those results depend on (the tools' versions and configuration files). Loaded only through `import()`.

import { createHash } from "node:crypto"
import { AspecLintError, codePointCompare } from "../core/index.ts"
import { bufRunner } from "./buf/run.ts"
import { moduleBufConfig } from "./buf/load.ts"
import type {
  PreparedTool,
  ToolConfig,
  ToolId,
  ToolInput,
  ToolIO,
  ToolResult,
  ToolRuleSetting,
  ToolRunner,
} from "./contract.ts"
import { graphqlEslintRunner } from "./graphql-eslint/run.ts"
import { toolOfDiscoveredName } from "./discovery.ts"
import { defaultToolIO } from "./io.ts"
import { redoclyRunner } from "./redocly/run.ts"
import { spectralRunner } from "./spectral/run.ts"

export type * from "./contract.ts"
export { toolErrorResult } from "./errors.ts"
export { TOOL_FILES, toolFilesOf, type ToolFileKind } from "./discovery.ts"

const RUNNERS: Readonly<Record<ToolId, ToolRunner>> = {
  spectral: spectralRunner,
  redocly: redoclyRunner,
  "graphql-eslint": graphqlEslintRunner,
  buf: bufRunner,
}

/** The tool whose preset an alias names (`<tool>:<preset>`); undefined for the linter's own presets. */
export const toolOfPreset = (name: string): ToolId | undefined => {
  const prefix = name.slice(0, name.indexOf(":"))
  return prefix === "spectral" || prefix === "redocly" || prefix === "graphql-eslint" ? prefix : undefined
}

/** The tool that reads an imported configuration of a dialect (a vacuum ruleset is a Spectral ruleset). */
export const toolOfDialect = (dialect: string | undefined): ToolId | undefined => {
  if (dialect === "spectral" || dialect === "vacuum") return "spectral"
  return dialect === "redocly" || dialect === "buf" ? dialect : undefined
}

/** The tool that reads a configuration file given or found by name: `redocly.yaml`, `buf.yaml`, else a Spectral ruleset. */
export const toolOfFile = (file: string): ToolId => {
  const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1)
  return name === "redocly.yaml" ? "redocly" : name === "buf.yaml" ? "buf" : "spectral"
}

/**
 * The tool that reads an imported configuration file by its name alone: a name of the tools the linter runs on
 * discovery or a module configuration (`buf.yaml`), and `.redocly.yaml`/`redocly.yml`; undefined when the name does not
 * tell.
 */
export const toolOfImportName = (file: string): ToolId | undefined => {
  const name = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1)
  if (/^\.?redocly\.ya?ml$/.test(name)) return "redocly"
  const tool = toolOfDiscoveredName(name)
  return tool === "graphql-eslint" ? undefined : tool
}

/** The runner of a tool. */
export const runnerFor = (tool: ToolId): ToolRunner => RUNNERS[tool]

/** The tools of a configuration, loaded. */
export interface PreparedTools {
  readonly tools: readonly PreparedTool[]
  /** The key of what the tools' results depend on: tools, versions, settings and configuration file contents. */
  key(): Promise<string>
  /** The results of every tool that lints documents of the input's kind, tool after tool in configuration order. */
  lint(input: ToolInput): Promise<ToolResult[]>
  /**
   * The tools with `settings` added to the rules of the tools that extend presets or rulesets (the settings of the
   * documents a scope of the configuration applies to), loaded once per `key`.
   */
  withSettings(key: string, settings: readonly ToolRuleSetting[]): Promise<PreparedTools>
}

const contents = async (file: string, io: ToolIO): Promise<string> => {
  try {
    return await io.readFile(file)
  } catch {
    return "\0missing"
  }
}

/** Every setting but an optional one must name a rule of one of the tools that take settings. */
const checkClaimed = (tools: readonly PreparedTool[]): void => {
  const named = new Map<string, string>()
  for (const tool of tools)
    for (const setting of tool.config.rules ?? [])
      if (setting.optional !== true) named.set(setting.name, tool.config.origin)
  const claimed = new Set(tools.flatMap((tool) => [...tool.claimed]))
  const unclaimed = [...named].filter(([name]) => !claimed.has(name)).sort(([a], [b]) => codePointCompare(a, b))
  const [first] = unclaimed
  if (first !== undefined)
    throw new AspecLintError(
      "ruleset-invalid",
      `"${first[1]}" sets ${unclaimed.map(([name]) => `"${name}"`).join(", ")}, which no rule of the configuration defines`,
    )
}

/** The results of a tool but those of the rules its configuration turns off. */
const withoutOff = (tool: PreparedTool, results: readonly ToolResult[]): readonly ToolResult[] => {
  const off = tool.config.off
  if (off === undefined || off.length === 0) return results
  const names = new Set(off)
  return results.filter((result) => !names.has(result.code))
}

/** The configurations with `settings` added to the rules of every tool that extends presets or rulesets. */
const withSettings = (configs: readonly ToolConfig[], settings: readonly ToolRuleSetting[]): ToolConfig[] =>
  configs.map((config) =>
    config.extends === undefined ? config : { ...config, rules: [...(config.rules ?? []), ...settings] },
  )

const loadAll = async (configs: readonly ToolConfig[], io: ToolIO): Promise<PreparedTool[]> => {
  const tools: PreparedTool[] = []
  for (const config of configs) tools.push(await runnerFor(config.tool).load(config, io))
  return tools
}

/** The prepared tools of loaded `tools`; `variant` loads them again with more settings. */
const prepared = (
  tools: readonly PreparedTool[],
  io: ToolIO,
  variant: (key: string, settings: readonly ToolRuleSetting[]) => Promise<PreparedTools>,
): PreparedTools => ({
  tools,
  key: async () => {
    const hash = createHash("sha256")
    for (const tool of tools) {
      const { config } = tool
      hash.update(
        JSON.stringify([
          tool.tool,
          config.origin,
          config.file ?? null,
          config.extends ?? [],
          config.rules ?? [],
          config.off ?? [],
        ]),
      )
      hash.update(JSON.stringify(Object.entries(tool.versions)))
      for (const file of tool.files) hash.update(`\0${file}\0${await contents(file, io)}`)
    }
    return hash.digest("hex")
  },
  lint: async (input) => {
    const results: ToolResult[] = []
    for (const tool of tools) if (tool.accepts(input.kind)) results.push(...withoutOff(tool, await tool.lint(input)))
    return results
  },
  withSettings: variant,
})

/**
 * Loads the tools of `configs` (in order); a missing package rejects with `vendor-missing`. `scoped`: the settings
 * that apply to some documents only (`withSettings` adds them per document); with the configurations' own settings,
 * each must name a rule of a tool unless it is optional.
 */
export const prepareTools = async (
  configs: readonly ToolConfig[],
  io: Partial<ToolIO> = {},
  scoped: readonly ToolRuleSetting[] = [],
): Promise<PreparedTools> => {
  const toolIO: ToolIO = { ...defaultToolIO, ...io }
  const tools = await loadAll(configs, toolIO)
  // scoped settings are checked once with every setting at once (each document gets its own variant)
  checkClaimed(scoped.length === 0 ? tools : await loadAll(withSettings(configs, scoped), toolIO))
  const variants = new Map<string, Promise<PreparedTools>>()
  const variant = (key: string, settings: readonly ToolRuleSetting[]): Promise<PreparedTools> => {
    let found = variants.get(key)
    if (found === undefined) {
      found = loadAll(withSettings(configs, settings), toolIO).then((loaded) => prepared(loaded, toolIO, variant))
      variants.set(key, found)
    }
    return found
  }
  return prepared(tools, toolIO, variant)
}

/**
 * The definition of a JavaScript or TypeScript ruleset file as data (for the converter): loaded as the runner loads it,
 * presets, core functions and formats named, other code opaque (`custom:<name>`).
 */
export const rulesetDefinition = async (file: string, io: Partial<ToolIO> = {}): Promise<unknown> =>
  (await import("./spectral/definition.ts")).rulesetDefinition(file, { ...defaultToolIO, ...io })

/** The module configuration file of the protobuf files `files` that has a lint section; undefined without one. */
export const moduleConfigOf = (files: readonly string[], io: Partial<ToolIO> = {}): Promise<string | undefined> =>
  moduleBufConfig(files, { ...defaultToolIO, ...io })
