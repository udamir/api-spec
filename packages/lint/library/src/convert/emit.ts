// YAML text of a converted configuration: maps in block style, short values (a check, a list of names) in flow style,
// strings plain when nothing in them can be read otherwise, else double-quoted (JSON).

const PLAIN = /^[A-Za-z0-9_./][A-Za-z0-9_./ -]*$/
const RESERVED = /^(?:true|false|yes|no|on|off|null|~|[-+]?[\d.]+(?:e[-+]?\d+)?)$/i
/** Flow values longer than this are written in block style. */
const FLOW_WIDTH = 100

/** A string as a YAML scalar. */
export const scalar = (value: string): string =>
  PLAIN.test(value) && !RESERVED.test(value) && !value.endsWith(" ") ? value : JSON.stringify(value)

const isMap = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** A value in flow style. */
const flow = (value: unknown): string => {
  if (typeof value === "string") return scalar(value)
  if (Array.isArray(value)) return `[${value.map(flow).join(", ")}]`
  if (isMap(value)) {
    const members = Object.entries(value).map(([key, item]) => `${scalar(key)}: ${flow(item)}`)
    return members.length === 0 ? "{}" : `{ ${members.join(", ")} }`
  }
  return JSON.stringify(value)
}

const isComposite = (value: unknown): boolean => Array.isArray(value) || isMap(value)

/** Lines of a value under a key or list dash at `indent` (the key or dash already written by the caller). */
const blockLines = (value: unknown, indent: string): { inline: string; lines: string[] } => {
  const text = flow(value)
  if (!isComposite(value) || text.length <= FLOW_WIDTH || text === "{}" || text === "[]")
    return { inline: ` ${text}`, lines: [] }
  return { inline: "", lines: emitBlock(value, `${indent}  `) }
}

/** A map or list in block style at `indent`. */
export const emitBlock = (value: unknown, indent = ""): string[] => {
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => {
      const { inline, lines } = blockLines(item, indent)
      return lines.length === 0 ? [`${indent}-${inline}`] : [`${indent}-`, ...lines]
    })
  /* v8 ignore next -- block style is for maps and lists */
  if (!isMap(value)) return [`${indent}${flow(value)}`]
  return Object.entries(value).flatMap(([key, item]) => {
    const { inline, lines } = blockLines(item, indent)
    return [`${indent}${scalar(key)}:${inline}`, ...lines]
  })
}

/** A configuration as YAML: `header` lines as comments, then its members in block style. */
export const emitConfig = (config: Readonly<Record<string, unknown>>, header: readonly string[]): string =>
  `${[...header.map((line) => `# ${line}`), ...emitBlock(config)].join("\n")}\n`
