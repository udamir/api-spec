// Help texts in yargs' layout (what Spectral CLI prints), with fast-lint's name.

import { GLOBAL_OPTIONS, LINT_OPTIONS, type OptionSpec } from "./options.ts"

export const NAME = "fast-lint"

const LINT_DESCRIPTION = "lint JSON/YAML documents and protobuf modules from files"

const quoted = (values: readonly string[]): string => values.map((value) => `"${value}"`).join(", ")

const defaultText = (value: OptionSpec["default"]): string => {
  if (value === undefined) return ""
  return ` [default: ${typeof value === "string" ? `"${value}"` : String(value)}]`
}

const typeText = (spec: OptionSpec): string =>
  `[${spec.type === "array" ? "string" : spec.type}]${spec.choices === undefined ? "" : ` [choices: ${quoted(spec.choices)}]`}${defaultText(spec.default)}`

/** One option table: `  -e, --encoding  description  [string] …`, the first column padded as yargs pads it. */
const optionTable = (specs: readonly OptionSpec[]): string[] => {
  const none = specs.some((spec) => spec.alias !== undefined) ? "    " : ""
  const left = (spec: OptionSpec): string => `  ${spec.alias === undefined ? none : `-${spec.alias}, `}--${spec.name}`
  const width = Math.max(...specs.map((spec) => left(spec).length)) + 2
  return specs.map((spec) => `${left(spec).padEnd(width)}${spec.description}  ${typeText(spec)}`)
}

/** `fast-lint --help`. */
export const mainHelp = (): string =>
  [
    `${NAME} <command>`,
    "",
    "Commands:",
    `  ${NAME} lint [documents..]  ${LINT_DESCRIPTION}`,
    "",
    "Options:",
    ...optionTable(GLOBAL_OPTIONS),
  ].join("\n")

/** `fast-lint lint --help`. */
export const lintHelp = (): string =>
  [
    `${NAME} lint [documents..]`,
    "",
    LINT_DESCRIPTION,
    "",
    "Positionals:",
    "  documents  Location of JSON/YAML documents, .proto files or buf.yaml files. Can be either a file or a glob.  [array] [default: []]",
    "",
    "Options:",
    ...optionTable([...GLOBAL_OPTIONS, ...LINT_OPTIONS]),
  ].join("\n")
