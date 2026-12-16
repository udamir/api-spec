// The errors and error results of tools: a missing package fails the run and names what to install; a tool that throws
// on one document becomes one `tool-error` result for that document; an installed version outside the tested majors is
// one warning per package and process.

import { AspecLintError, EMPTY_RANGE, errorMessage, getProp, toPointer } from "../core/index.ts"
import type { ToolId, ToolResult } from "./contract.ts"

/** The error of a configuration whose tool packages (or program) are not installed. */
export const toolMissing = (origin: string, tool: ToolId, missing: readonly string[]): AspecLintError =>
  new AspecLintError(
    "vendor-missing",
    `"${origin}" uses ${tool} rules: install ${missing.join(" ")} (pnpm add -D ${missing.join(" ")})`,
  )

/** The errors an aggregate of errors stands for (nested aggregates flattened); an aggregate of none stands for itself. */
const leavesOf = (error: unknown): unknown[] =>
  error instanceof AggregateError && error.errors.length > 0 ? error.errors.flatMap(leavesOf) : [error]

/** One validation error of a tool, at the configuration file and, when the tool gives one, the pointer of its path. */
const placed = (file: string, error: unknown): Error => {
  const path = getProp(error, "path")
  const at = Array.isArray(path) && path.length > 0 ? `#${toPointer(path.map(String))}: ` : ""
  const source = getProp(error, "source")
  return Object.assign(new AspecLintError("ruleset-invalid", `${at}${errorMessage(error)}`), {
    source: typeof source === "string" ? source : file,
    ...(getProp(error, "range") === undefined ? {} : { range: getProp(error, "range") }),
  })
}

/**
 * The error of a configuration a tool cannot load: an aspec lint error as it is; the tool's validation errors (an
 * aggregate) as an aggregate of them, each at the configuration file and the pointer the tool gives; any other error
 * named after the configuration and the tool.
 */
export const toolConfigError = (file: string, tool: ToolId, error: unknown): Error =>
  error instanceof AspecLintError
    ? error
    : error instanceof AggregateError
      ? new AggregateError(
          leavesOf(error).map((leaf) => placed(file, leaf)),
          `Invalid ${tool} configuration ${file}`,
        )
      : new AspecLintError("ruleset-invalid", `"${file}" (${tool}): ${errorMessage(error)}`)

/** The one result of a document a tool failed on. */
export const toolErrorResult = (tool: ToolId, source: string | null, error: unknown): ToolResult => ({
  code: "tool-error",
  message: `${tool} failed: ${errorMessage(error)}`,
  path: [],
  severity: 0,
  ...(source === null ? {} : { source }),
  range: EMPTY_RANGE,
  tool,
})

const warned = new Set<string>()

/** Warns once per package when its installed major version is not one the runner was tested with. */
export const checkTestedMajor = (name: string, version: string, majors: readonly number[]): void => {
  const major = Number(version.split(".")[0])
  if (majors.includes(major) || warned.has(name)) return
  warned.add(name)
  process.emitWarning(`${name} ${version} is outside the tested versions (major ${majors.join(", ")})`, {
    code: "ASPEC_LINT_VENDOR_VERSION",
  })
}
