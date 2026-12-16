// The spelling of an untouched null, boolean or number scalar that is written back as it was read (the spellings
// aspec's CLI keeps when it edits a document): `~`, `Null`, an empty value, `True`, and the trailing zeros of a decimal
// fraction (`1.0`, `0.50`). Elsewhere the writer's own text is the canonical one.

/** A number with at least `digits` fraction digits, as a float read with trailing zeros is written back. */
const padded = (value: number, digits: number): string | undefined => {
  const text = JSON.stringify(value)
  if (!/^[0-9]+(?:\.[0-9]+)?$/.test(text)) return undefined
  const dot = text.indexOf(".")
  const have = dot === -1 ? 0 : text.length - dot - 1
  return (dot === -1 ? `${text}.` : text) + "0".repeat(digits - have)
}

/**
 * The text to write for the scalar `value` read from `source` (a candidate: empty, `~`, a `Null`, `True` or `False`
 * word, or a decimal fraction ending in `0`), where it differs from the writer's; else undefined. A null or a boolean
 * keeps its source (a tagged one that does not fit its tag is not JSON data, which `patch` refuses).
 */
export const spellingOf = (value: unknown, source: string): string | undefined => {
  if (value === null || typeof value === "boolean") return source
  // a fraction ending in `0` always has more digits than the writer's text of its number (`1.0`: `1`)
  return typeof value === "number" ? padded(value, source.length - source.indexOf(".") - 1) : undefined
}
