// The parts of a configuration that external tools run: `extends` entries naming a tool's preset (or a ruleset file
// that tool reads) and `import:` entries of tool configuration files. They are taken out of the native configuration
// before it compiles, and become one tool configuration each: a preset or ruleset extension is merged into one
// configuration per tool (with the configuration's settings that the native rules do not define), an import runs
// the imported file unchanged. Loaded on first use by the native front end.

import { dirname, resolve } from "node:path"
import { AspecLintError, getProp, getString, isPlainObject } from "../../core/index.ts"
import type { ToolConfig, ToolExtends, ToolId, ToolRuleSetting } from "../../vendors/index.ts"
import type { Collected, Operation } from "./collect.ts"

/** One `import:` entry: its file (relative to the configuration's directory), the dialect written and the rules it turns off. */
const importOf = (entry: unknown, file: string) => {
  const written = isPlainObject(entry) ? String(entry["file"]) : String(entry)
  const path = /^https?:/i.test(written) ? written : resolve(dirname(file), written)
  const rules = getProp(entry, "rules")
  return { file: path, dialect: getString(entry, "dialect"), off: isPlainObject(rules) ? Object.keys(rules) : [] }
}

/**
 * Takes the tool presets and tool ruleset files out of `collected.builtins` (in place) and turns them and the `import:`
 * entries into tool configurations (one per extended tool, then one per import, in order).
 */
export const splitTools = async (collected: Collected): Promise<ToolConfig[]> => {
  const { toolOfDialect, toolOfFile, toolOfImportName, toolOfPreset } = await import("../../vendors/index.ts")
  const root = collected.root.file
  const extended = new Map<ToolId, ToolExtends[]>()
  const add = (tool: ToolId, entry: ToolExtends): void => {
    const list = extended.get(tool)
    if (list === undefined) extended.set(tool, [entry])
    else list.push(entry)
  }
  const kept = collected.builtins.filter((use) => {
    if (use.kind === "ruleset") {
      add(toolOfFile(use.name), { kind: "file", file: use.name, mode: use.mode })
      return false
    }
    const tool = toolOfPreset(use.name)
    if (tool === undefined) return true
    add(tool, { kind: "preset", name: use.name, mode: use.mode })
    return false
  })
  collected.builtins.splice(0, Infinity, ...kept)
  const tools: ToolConfig[] = [...extended].map(([tool, entries]) => ({ tool, origin: root, extends: entries }))
  const imports = [collected.root.data["import"] ?? []].flat()
  for (const entry of imports) {
    const { file, dialect, off } = importOf(entry, root)
    const tool = dialect === undefined ? toolOfImportName(file) : toolOfDialect(dialect)
    if (tool === undefined)
      throw new AspecLintError(
        "ruleset-invalid",
        `${root}: cannot tell which tool reads ${file}: write { file, dialect }`,
      )
    tools.push({ tool, origin: root, file, ...(off.length === 0 ? {} : { off }) })
  }
  return tools
}

type Setting = Extract<Operation, { kind: "set" }>

const isSetting = (operation: Operation): operation is Setting => operation.kind === "set"

/** The tool setting of a configuration's setting; `optional`: it also names a rule of the native catalog. */
export const toSetting = (operation: Setting, optional: boolean): ToolRuleSetting => ({
  name: operation.name,
  severity: operation.value,
  ...(operation.options === undefined ? {} : { options: operation.options }),
  ...(optional ? { optional } : {}),
})

/**
 * The tool settings of the scoped settings (`apis`, `overrides`), in their order: a setting in `unknown` (no native rule
 * defines it) must name a rule of a tool, any other may. Each applies to the tools for its documents only.
 */
export const scopedToolSettings = (
  scoped: readonly Operation[],
  unknown: readonly Operation[],
): Map<Operation, ToolRuleSetting> =>
  new Map(scoped.filter(isSetting).map((operation) => [operation, toSetting(operation, !unknown.includes(operation))]))

/**
 * The extended tools with the settings the native rules do not define (each tool applies those naming its rules):
 * `settings` must name a rule of a tool, `catalog` (settings that named rules of the native catalog) may.
 */
export const withToolSettings = (
  tools: readonly ToolConfig[],
  settings: readonly Operation[],
  catalog: readonly Operation[] = [],
): ToolConfig[] => {
  const rules = [
    ...settings.filter(isSetting).map((operation) => toSetting(operation, false)),
    ...catalog.filter(isSetting).map((operation) => toSetting(operation, true)),
  ]
  return tools.map((tool) => (tool.extends === undefined || rules.length === 0 ? tool : { ...tool, rules }))
}
