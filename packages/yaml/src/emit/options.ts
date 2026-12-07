// The writer's options: one style per kind of string, the indentation and the width of folded blocks.

import { at } from "./at.ts"

/** A one-row (flow) scalar style. */
export type FlowStyle = "plain" | "single" | "double"

/**
 * How `stringify`, `yamlScalar` and `yamlKey` write strings. Numbers, booleans and null are always plain. Whatever the
 * style, a string is never written so that a YAML 1.1 or 1.2 reader types it differently (`yes`, `null`, `1.0`,
 * `0x1`, `~`, `2026-01-01`, `<<` and the like are quoted), and a style that cannot write a value exactly falls back
 * to `quote`, then to `"double"`, which writes every string.
 */
export interface ScalarOptions {
  /**
   * One-line strings: `"plain"` (default: plain where it reads back as the same string, else `quote`), `"single"` or
   * `"double"` (every one-line string quoted; `"single"` falls back to `"double"` for a string that needs escapes).
   */
  readonly string?: FlowStyle | undefined
  /**
   * Strings and keys that cannot be plain: `"double"` (default: a JSON string, with DEL, the C1 controls, U+2028,
   * U+2029 and U+FEFF escaped as well) or `"single"` (`"double"` for a string that needs escapes).
   */
  readonly quote?: "single" | "double" | undefined
  /**
   * Strings with a line break: `"literal"` (default, `|`), `"folded"` (`>`), `"double"` (one row, `\n` escaped), or
   * `"single"` / `"plain"` (several rows, a line break written as an empty row). Block scalars carry the chomping
   * indicator the value needs (`-` no final line break, none for one, `+` for more) and an indentation indicator when
   * the first line starts with a space.
   */
  readonly multiline?: "literal" | "folded" | FlowStyle | undefined
  /** Keys: `"plain"` (default, else `quote`), `"single"` or `"double"`. A key with a line break is one-row double. */
  readonly key?: FlowStyle | undefined
  /**
   * Folded blocks only: lines longer than this many characters (indentation not counted) are folded at single spaces.
   * Default 0: folded only at the string's own line breaks; 0, a negative number or `Infinity` never fold.
   */
  readonly lineWidth?: number | undefined
  /**
   * Spaces per indentation level, 1 to 9 (default 2). For `yamlScalar`, the indentation of the rows after the first of
   * a multi-row scalar.
   */
  readonly indent?: number | undefined
}

/** A node's path: mapping keys and sequence indexes from the root. */
export type Path = readonly (string | number)[]

/** A comment and where it belongs. */
export interface YamlComment {
  /** The node it belongs to (`[]`: the document). */
  readonly path: Path
  /** Above the node, on its key's line (a scalar value follows on a later line), or after it. */
  readonly placement: "before" | "key" | "after"
  /** The comment's text without `#` (an empty comment is a space); lines of one place joined by line breaks. */
  readonly text: string
}

/** The options of `stringify`: the scalar styles, the order of keys and the comments to write. */
export interface StringifyOptions extends ScalarOptions {
  /**
   * The order of a mapping's keys: called for every mapping (parents before children) with the mapping and its path;
   * the keys it lists that the mapping has come first, in its order, and the others after them in theirs. The path
   * array is reused between calls: copy it to keep it. Default: the value's own order.
   */
  readonly keys?: ((value: object, path: Path) => readonly string[]) | undefined
  /**
   * Comments to write at their nodes, as `parseDocument` reads them: `before` a member or item on the rows above it
   * (at the root: above the document, followed by an empty row), `key` between a member's key and its value (written
   * on the rows below the key), `after` a node on its row (a scalar, `{}`, `[]`; in a block scalar's header) or on the
   * rows below a collection (at the end of the document: after an empty row). A comment whose path is not in the value
   * is not written.
   */
  readonly comments?: readonly YamlComment[] | undefined
}

export const PLAIN_STYLE = 0
export const SINGLE_STYLE = 1
export const DOUBLE_STYLE = 2
export const LITERAL_STYLE = 3
export const FOLDED_STYLE = 4

/** Options with every value resolved and checked. */
export interface Styles {
  string: number
  quote: number
  multiline: number
  key: number
  width: number
  indent: number
  /** `indent` spaces. */
  pad: string
  /** `indent` as an indentation indicator. */
  digit: string
}

const fail = (name: string, value: unknown): never => {
  throw new TypeError(`@api-spec/yaml: invalid option ${name}: ${String(value)}`)
}

const FLOW: Readonly<Record<string, number>> = { plain: PLAIN_STYLE, single: SINGLE_STYLE, double: DOUBLE_STYLE }
const MULTILINE: Readonly<Record<string, number>> = { ...FLOW, literal: LITERAL_STYLE, folded: FOLDED_STYLE }
const QUOTE: Readonly<Record<string, number>> = { single: SINGLE_STYLE, double: DOUBLE_STYLE }

const style = (table: Readonly<Record<string, number>>, name: string, value: unknown, fallback: number): number => {
  if (value === undefined) return fallback
  const found = typeof value === "string" && Object.hasOwn(table, value) ? table[value] : undefined
  return found ?? fail(name, value)
}

const indentOf = (value: unknown): number => {
  if (value === undefined) return 2
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 9
    ? value
    : fail("indent", value)
}

const widthOf = (value: unknown): number => {
  if (value === undefined) return 0
  if (typeof value !== "number" || Number.isNaN(value)) return fail("lineWidth", value)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

const PADS = ["", " ", "  ", "   ", "    ", "     ", "      ", "       ", "        ", "         "]

/** Resolves `options` into `into` (checked; a TypeError for an unknown value). */
export const resolveInto = (into: Styles, options: ScalarOptions): Styles => {
  into.string = style(FLOW, "string", options.string, PLAIN_STYLE)
  into.quote = style(QUOTE, "quote", options.quote, DOUBLE_STYLE)
  into.multiline = style(MULTILINE, "multiline", options.multiline, LITERAL_STYLE)
  into.key = style(FLOW, "key", options.key, PLAIN_STYLE)
  into.width = widthOf(options.lineWidth)
  into.indent = indentOf(options.indent)
  into.pad = at(PADS, into.indent)
  into.digit = String(into.indent)
  return into
}

/** `options` resolved into a new object. */
export const resolve = (options: ScalarOptions): Styles =>
  resolveInto(
    {
      string: PLAIN_STYLE,
      quote: DOUBLE_STYLE,
      multiline: LITERAL_STYLE,
      key: PLAIN_STYLE,
      width: 0,
      indent: 2,
      pad: "",
      digit: "",
    },
    options,
  )
