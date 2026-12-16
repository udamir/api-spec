// How messages name a value of the document: a string in straight double quotes (JSON escapes), any other value as
// JSON (`42`, `true`, `null`, `[1,2]`), `undefined` as text; values longer than `MAX_QUOTED` characters are cut with an
// ellipsis (inside the quotes of a string).

/** Longest quoted value a message prints. */
export const MAX_QUOTED = 60

/** A value of the document as messages quote it. */
export const quote = (value: unknown): string => {
  if (typeof value === "string")
    return JSON.stringify(value.length > MAX_QUOTED ? `${value.slice(0, MAX_QUOTED - 1)}…` : value)
  const json = JSON.stringify(value) as string | undefined
  // oxlint-disable-next-line typescript/no-base-to-string -- undefined, functions and symbols print as text
  return json === undefined ? String(value) : json.length > MAX_QUOTED ? `${json.slice(0, MAX_QUOTED - 1)}…` : json
}
