// One function decides how a scalar is written, so `stringify`, `yamlScalar` and `yamlKey` never disagree.

import { classify, ESCAPE, MULTILINE, PLAIN } from "./classify.ts"
import { flowRows, folded, literal } from "./multiline.ts"
import {
  DOUBLE_STYLE,
  FOLDED_STYLE,
  LITERAL_STYLE,
  PLAIN_STYLE,
  resolve,
  resolveInto,
  SINGLE_STYLE,
  type ScalarOptions,
  type Styles,
} from "./options.ts"
import { doubleQuoted, singleQuoted } from "./quote.ts"

/**
 * A one-row string of the kind `kind` that cannot be plain, in the `quote` style: single-quoted (`single`) except
 * where it needs escapes, or where it holds `'` and no `"` (double quotes need no escape then either, and
 * aspec's tree files stay byte-identical); else double-quoted.
 */
const fallbackQuoted = (s: string, kind: number, single: boolean): string =>
  single && kind !== ESCAPE && (!s.includes("'") || s.includes('"')) ? singleQuoted(s) : doubleQuoted(s)

/** A one-row string in the style `style` (plain, single or double), with the fallbacks. */
const oneRow = (s: string, style: number, styles: Styles): string => {
  if (style === DOUBLE_STYLE) return doubleQuoted(s)
  const kind = classify(s)
  if (kind === MULTILINE) return doubleQuoted(s)
  if (style === SINGLE_STYLE) return kind === ESCAPE ? doubleQuoted(s) : singleQuoted(s)
  return kind === PLAIN ? s : fallbackQuoted(s, kind, styles.quote === SINGLE_STYLE)
}

/** The multi-row style asked for, or undefined where it cannot write `s`. */
const asked = (s: string, styles: Styles, pad: string, indicator: string): string | undefined => {
  switch (styles.multiline) {
    case LITERAL_STYLE:
      return literal(s, pad, indicator)
    case FOLDED_STYLE:
      return folded(s, pad, indicator, styles.width)
    case PLAIN_STYLE:
      return flowRows(s, pad, "")
    case SINGLE_STYLE:
      return flowRows(s, pad, "'")
    default:
      return undefined
  }
}

/** A string with a line break: the `multiline` style, else `quote` (single-quoted rows), else double. */
const multiline = (s: string, styles: Styles, pad: string, indicator: string): string => {
  const text = asked(s, styles, pad, indicator)
  if (text !== undefined) return text
  if (styles.quote === SINGLE_STYLE && styles.multiline !== SINGLE_STYLE)
    return flowRows(s, pad, "'") ?? doubleQuoted(s)
  return doubleQuoted(s)
}

/**
 * A string scalar. `pad` is the indentation of a multi-row scalar's rows after the first; `indicator` the indentation
 * indicator a block scalar may carry ("" where none may be written: readers disagree on its meaning at the root).
 */
export const stringText = (s: string, styles: Styles, pad: string, indicator: string): string => {
  if (styles.string === PLAIN_STYLE) {
    const kind = classify(s)
    if (kind === PLAIN) return s
    if (kind === MULTILINE) return multiline(s, styles, pad, indicator)
    return fallbackQuoted(s, kind, styles.quote === SINGLE_STYLE)
  }
  if (s.includes("\n")) return multiline(s, styles, pad, indicator)
  return oneRow(s, styles.string, styles)
}

/** A key: one row in the `key` style; a key with a line break is double-quoted. */
export const keyText = (key: string, styles: Styles): string => oneRow(key, styles.key, styles)

/**
 * A number as every reader reads it back: `-0` as `-0.0` (a YAML 1.1 reader reads the integer `-0` as 0), `.inf`,
 * `-.inf`, `.nan`.
 */
export const numberText = (n: number): string => {
  if (Number.isFinite(n)) return n === 0 && 1 / n < 0 ? "-0.0" : String(n)
  if (Number.isNaN(n)) return ".nan"
  return n > 0 ? ".inf" : "-.inf"
}

const DEFAULTS = resolve({})
/** Resolved options of the current call (these functions call no user code, so one object serves every call). */
const SCRATCH = resolve({})
/** The options object checked last: each object is checked when first used, its values are read on every call. */
let checked: ScalarOptions | undefined

/** `options` resolved (and checked) into the scratch object. */
const resolved = (options: ScalarOptions): Styles => {
  const styles = resolveInto(SCRATCH, options)
  checked = options
  return styles
}

/** Whether `style` asks for plain where safe (the fast path: a plain result needs no other option). */
const plainAsked = (options: ScalarOptions, style: unknown): boolean => {
  if (options !== checked) resolved(options)
  return style === undefined || style === "plain"
}

/** A one-row string of the kind `kind` (classified, no line break) where plain was asked for. */
const quoted = (s: string, kind: number, options: ScalarOptions): string => {
  if (kind === PLAIN) return s
  return fallbackQuoted(s, kind, options.quote === "single")
}

/**
 * The text of a scalar as `stringify` writes it as a member value or a sequence item: a string in the style the
 * options ask for (rows after the first of a multi-row string start with `indent` spaces), a number, a boolean or
 * null plain. Exactly the text `stringify` writes for it under the same options.
 */
export function yamlScalar(value: string | number | boolean | null, options?: ScalarOptions): string {
  if (typeof value === "string") {
    if (options === undefined) return stringText(value, DEFAULTS, DEFAULTS.pad, DEFAULTS.digit)
    if (plainAsked(options, options.string)) {
      const kind = classify(value)
      if (kind !== MULTILINE) return quoted(value, kind, options)
    }
    const styles = resolved(options)
    return stringText(value, styles, styles.pad, styles.digit)
  }
  if (typeof value === "number") return numberText(value)
  if (typeof value === "boolean") return value ? "true" : "false"
  if (value === null) return "null"
  throw new TypeError(`@api-spec/yaml: yamlScalar takes a string, a number, a boolean or null, not ${typeof value}`)
}

/** The text of a mapping key (without the colon) as `stringify` writes it, in the `key` style of the options. */
export function yamlKey(key: string, options?: ScalarOptions): string {
  if (typeof key !== "string") throw new TypeError(`@api-spec/yaml: yamlKey takes a string, not ${typeof key}`)
  if (options === undefined) return keyText(key, DEFAULTS)
  if (plainAsked(options, options.key)) {
    const kind = classify(key)
    if (kind !== MULTILINE) return quoted(key, kind, options)
  }
  return keyText(key, resolved(options))
}
