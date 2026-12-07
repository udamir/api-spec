// The `fast-lint.yaml` text of a migration: a header comment, then the members in block style; nested values (an
// import entry with its dialect, a setting with options) in flow style, which is JSON and therefore YAML.

import { isPlainObject } from "@api-spec/lint-core"

const PLAIN = /^[A-Za-z0-9_./][A-Za-z0-9_./ -]*$/
const RESERVED = /^(?:true|false|yes|no|on|off|null|~|[-+]?[\d.]+(?:e[-+]?\d+)?)$/i

/** A string as a YAML scalar: plain when nothing in it can be read otherwise, else double-quoted (JSON). */
const scalar = (value: string): string =>
  PLAIN.test(value) && !RESERVED.test(value) && !value.endsWith(" ") ? value : JSON.stringify(value)

/** A key or value in flow style. */
const flow = (value: unknown): string => (typeof value === "string" ? scalar(value) : JSON.stringify(value))

const entryLine = (value: unknown): string => {
  if (!isPlainObject(value)) return flow(value)
  const members = Object.entries(value).map(([key, item]) => `${scalar(key)}: ${flow(item)}`)
  return `{ ${members.join(", ")} }`
}

/** A configuration as `fast-lint migrate` writes it: lists (`import`, `ignoreFiles`) and maps (`rules`). */
export type MigrationConfig = Readonly<Record<string, readonly unknown[] | Readonly<Record<string, unknown>>>>

/** A member: a list or a map. */
const memberLines = (key: string, value: MigrationConfig[string]): string[] =>
  Array.isArray(value)
    ? [`${key}:`, ...value.map((item) => `  - ${entryLine(item)}`)]
    : [`${key}:`, ...Object.entries(value).map(([name, item]) => `  ${scalar(name)}: ${entryLine(item)}`)]

/** The configuration as YAML: `header` lines as comments, then each member. */
export const renderConfig = (config: MigrationConfig, header: readonly string[]): string => {
  const lines = header.map((line) => `# ${line}`)
  for (const [key, value] of Object.entries(config)) lines.push(...memberLines(key, value))
  return `${lines.join("\n")}\n`
}
