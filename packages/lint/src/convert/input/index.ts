// The input of a conversion: the configuration files given (else the ones found in the working directory), each read
// and converted by the reader of its shape into a draft. With `keep: import`, a ruleset file whose rules did not all
// convert is extended with its rules off and those rules on (so only they run through the tool), and a configuration
// file the native configuration can import is imported with the rules that converted turned off (so no rule runs
// twice); their unconverted entries become `imported`.

import { isAbsolute, relative, resolve, sep } from "node:path"
import { AspecLintError, codePointCompare } from "../../core/index.ts"
import { IMPORT_DIALECTS, SHAPES, type Tool } from "../mapping/tools.ts"
import type { ConvertContext } from "../settings/context.ts"
import { Draft, ON } from "../settings/draft.ts"
import type { KeepMode } from "../types.ts"
import { convertAssertions } from "./assertions.ts"
import { convertModule } from "./module.ts"
import { convertPlugin } from "./plugin.ts"
import { readSource, type Source } from "./read.ts"
import { convertRuleset, rulesetState } from "./rulesets.ts"

/** A path relative to the working directory, with `/` separators. */
export const relativePath = (cwd: string, path: string): string => relative(cwd, path).split(sep).join("/")

/**
 * The configuration files of a directory, in discovery order (the discovery list of the tool runners, every kind, or
 * the kinds of `tool`); rejects when there is none.
 */
export const discoverFiles = async (context: ConvertContext, tool?: Tool): Promise<string[]> => {
  const { toolFilesOf } = await import("../../vendors/index.ts")
  const names = (await context.io.listDirectory(context.cwd)) ?? []
  const found = toolFilesOf(names, "all", tool).map((name) => resolve(context.cwd, name))
  if (found.length === 0)
    throw new AspecLintError(
      "ruleset-not-found",
      `No ${tool === undefined ? "" : `${tool} `}configuration to convert found in ${context.cwd}`,
    )
  return found
}

/** Marks the unconvertible entries of a draft as run by the kept file. */
const markImported = (draft: Draft, names?: ReadonlySet<string>): void => {
  draft.entries.forEach((entry, index) => {
    if (entry.outcome === "unconvertible" && (names === undefined || names.has(entry.id)))
      draft.entries[index] = { ...entry, outcome: "imported" }
  })
}

/** Converts a ruleset file; with `keep: import`, its unconverted rules still run through the tool. */
const rulesetFile = async (context: ConvertContext, draft: Draft, source: Source, keep: KeepMode): Promise<void> => {
  const state = rulesetState()
  await convertRuleset({ context, draft, state }, source.path, source.data)
  if (keep !== "import") return
  const kept = new Map([...state.kept].filter(([, severity]) => severity !== "off"))
  for (const id of draft.presetGaps) if (!state.own.has(id) && !state.kept.has(id)) kept.set(id, ON)
  if (kept.size === 0) return
  draft.extends.push([draft.file, "off"])
  for (const [id, severity] of kept) draft.toolSettings.set(id, severity)
  markImported(draft, new Set(kept.keys()))
}

/** Converts a file of another shape; with `keep: import`, a file with unconverted rules is imported too. */
const otherFile = async (context: ConvertContext, draft: Draft, source: Source, keep: KeepMode): Promise<void> => {
  const shape = SHAPES[source.tool]
  if (shape === "assertions") await convertAssertions({ context, draft }, source.path, source.data)
  else if (shape === "plugin") convertPlugin(context, draft, source.data)
  else convertModule(context, draft, source.data)
  const dialect = IMPORT_DIALECTS[source.tool]
  if (keep === "import" && dialect !== undefined && draft.hasUnconverted) {
    // the imported file runs only what did not convert: the rules the native configuration runs are off in it
    const off = [...draft.converted].sort(codePointCompare)
    const rules = Object.fromEntries(off.map((id) => [id, "off" as const]))
    draft.imports.push({ file: draft.file, dialect, ...(off.length === 0 ? {} : { rules }) })
    markImported(draft)
  }
}

/** Converts one file (absolute or relative to the working directory), as a configuration of `tool` when given. */
export const convertFile = async (
  context: ConvertContext,
  file: string,
  keep: KeepMode,
  tool?: Tool,
): Promise<Draft> => {
  const path = isAbsolute(file) ? file : resolve(context.cwd, file)
  const source = await readSource(context, path, tool)
  const draft = new Draft(relativePath(context.cwd, path), source.tool)
  if (SHAPES[source.tool] === "rulesets") await rulesetFile(context, draft, source, keep)
  else await otherFile(context, draft, source, keep)
  return draft
}
