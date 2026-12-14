// The implicit types of yaml-ast-parser's default schema in resolution order (null, bool, int, float, timestamp,
// merge): which one resolves a plain scalar's text. The loader sets `state.tag` to that type's tag, and the tag can
// outlive the node (a flow collection cut off by the end of the text leaves it to the node read after it), so the
// type itself matters, not only whether the value is null.

const NULL_TEXTS: ReadonlySet<string> = new Set(["~", "null", "Null", "NULL"])
const BOOL_TEXTS: ReadonlySet<string> = new Set(["true", "True", "TRUE", "false", "False", "FALSE"])
const FLOAT =
  /^(?:[-+]?(?:[0-9][0-9_]*)(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?|\.[0-9_]+(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/
const TIMESTAMP =
  /^([0-9][0-9][0-9][0-9])-([0-9][0-9]?)-([0-9][0-9]?)(?:(?:[Tt]|[ \t]+)([0-9][0-9]?):([0-9][0-9]):([0-9][0-9])(?:\.([0-9]*))?(?:[ \t]*(Z|([-+])([0-9][0-9]?)(?::([0-9][0-9]))?))?)?$/
const SEXAGESIMAL = /^(:[0-5]?[0-9])+$/

const isDigit = (code: number): boolean => code >= 0x30 && code <= 0x39
const isOctal = (code: number): boolean => code >= 0x30 && code <= 0x37
const isHex = (code: number): boolean =>
  isDigit(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66)

/** Digits (and `_`) from `index` to the end, each accepted by `accept`; at least one digit (`0b…`, `0x…`). */
const allDigits = (data: string, index: number, accept: (code: number) => boolean): boolean => {
  let digits = false
  for (; index < data.length; index++) {
    if (data[index] === "_") continue
    if (!accept(data.charCodeAt(index))) return false
    digits = true
  }
  return digits
}

/** Octal digits after a leading 0: -1 when all are (at least one), else where the decimal rule continues. */
const octalRun = (data: string, index: number): number => {
  let digits = false
  for (; index < data.length; index++) {
    if (data[index] === "_") continue
    if (!isOctal(data.charCodeAt(index))) return index
    digits = true
  }
  return digits ? -1 : index
}

/** Decimal digits from `index` up to an optional `:` (then sexagesimal groups). */
const decimalRun = (data: string, index: number): boolean => {
  let digits = false
  let last = ""
  for (; index < data.length; index++) {
    last = data.charAt(index)
    if (last === "_") continue
    if (last === ":") break
    if (!isDigit(data.charCodeAt(index))) return false
    digits = true
  }
  if (!digits) return false
  return last !== ":" || SEXAGESIMAL.test(data.slice(index))
}

/** After a leading `0` at `index`: `0`, `0b…`, `0x…`, octal, or the decimal rule where the octal digits stop. */
const fromZero = (data: string, index: number): boolean => {
  if (index + 1 === data.length) return true
  const marker = data[++index]
  if (marker === "b") return allDigits(data, index + 1, (code) => code === 0x30 || code === 0x31)
  if (marker === "x") return allDigits(data, index + 1, isHex)
  const stop = octalRun(data, index)
  return stop === -1 || decimalRun(data, stop)
}

/** `resolveYamlInteger`. */
export const isYamlInteger = (data: string): boolean => {
  // (never empty: only texts that start with a number's character get here)
  let index = 0
  if (data[0] === "-" || data[0] === "+") index++
  if (data[index] === "0") return fromZero(data, index)
  return decimalRun(data, index)
}

/** The null or bool tag of a text starting with a letter (or `~`): the only types such a text can have. */
const nullOrBool = (text: string): string | null => {
  const length = text.length
  if ((length === 1 || length === 4) && NULL_TEXTS.has(text)) return "tag:yaml.org,2002:null"
  if ((length === 4 || length === 5) && BOOL_TEXTS.has(text)) return "tag:yaml.org,2002:bool"
  return null
}

/** The numeric tag of a text starting with a sign, a digit, `.` or `_`: int, float or timestamp. */
const numeric = (text: string): string | null => {
  if (isYamlInteger(text)) return "tag:yaml.org,2002:int"
  if (FLOAT.test(text)) return "tag:yaml.org,2002:float"
  return TIMESTAMP.test(text) ? "tag:yaml.org,2002:timestamp" : null
}

/**
 * The tag of the first implicit type that resolves `text` (or null when none does). A type's text starts with
 * `~`, `n`, `N` (null), `t`, `T`, `f`, `F` (bool), a sign, a digit, `_` (int), `.` (float), `<` (merge), so the
 * first character picks the candidates.
 */
export const implicitTag = (text: string): string | null => {
  const start = FIRST[text.charCodeAt(0)] ?? 0
  if (start === NUMBER) return numeric(text)
  if (start === WORD) return nullOrBool(text)
  return start === MERGE && text === "<<" ? "tag:yaml.org,2002:merge" : null
}

const NUMBER = 1
const WORD = 2
const MERGE = 3
const FIRST = new Uint8Array(128)
for (const character of "+-._0123456789") FIRST[character.charCodeAt(0)] = NUMBER
for (const character of "nNtTfF~") FIRST[character.charCodeAt(0)] = WORD
FIRST[0x3c] = MERGE
