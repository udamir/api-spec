// e0d0fb4 copy (test oracle): `@stoplight/yaml` semantics over yaml-ast-parser's tree, as @api-spec/lint's adapters
// implemented them before the loader of `src/parse/spectral-yaml/`; the locator reports offsets instead of line ranges.

// The parts of `@stoplight/yaml-ast-parser`'s AST this package reads, and the scalar rules of its
// `scalarInference` module (ported: `determineScalarType`, `parseYamlBoolean`, `parseYamlBigInteger`, `parseYamlFloat`).

/** Node kinds of yaml-ast-parser. */
export const KIND = { SCALAR: 0, MAPPING: 1, MAP: 2, SEQ: 3, ANCHOR_REF: 4 } as const

export interface YamlMark {
  readonly line: number
  readonly column: number
  readonly toLineEnd: boolean
}

export interface YamlError {
  readonly name: string
  readonly reason: string
  readonly isWarning: boolean
  readonly mark: YamlMark
}

/** One AST node; which members are set depends on `kind`. */
export interface YNode {
  readonly kind: number
  readonly startPosition: number
  readonly endPosition: number
  readonly parent: YNode | null
  /** Scalar text, mapping value or alias target. */
  readonly value?: unknown
  readonly key?: unknown
  readonly mappings?: readonly unknown[]
  readonly items?: readonly unknown[]
  readonly referencesAnchor?: string
  readonly anchorId?: string
  readonly valueObject?: unknown
  readonly doubleQuoted?: boolean
  readonly singleQuoted?: boolean
  readonly plainScalar?: boolean
  readonly errors?: readonly YamlError[]
}

/** `@stoplight/yaml`'s `isObject`: any non-null object. */
export const isNode = (value: unknown): value is YNode => typeof value === "object" && value !== null

/** An alias inside the node it refers to (`isSelfReferencingAnchorRef` of `@stoplight/yaml`). */
export const isSelfReference = (alias: YNode): boolean => {
  for (let node = alias.parent; node !== null; node = node.parent) {
    if (node.anchorId !== undefined && node.anchorId === alias.referencesAnchor) return true
  }
  return false
}

/** The node of a member, or `undefined` when it is not an object. */
export const nodeOf = (value: unknown): YNode | undefined => (isNode(value) ? value : undefined)

const TYPE = { NULL: 0, BOOL: 1, INT: 2, FLOAT: 3, STRING: 4 } as const
type ScalarType = (typeof TYPE)[keyof typeof TYPE]

const NULLS: ReadonlySet<string> = new Set(["null", "Null", "NULL", "~", ""])
const BOOLS: ReadonlySet<string> = new Set(["true", "True", "TRUE", "false", "False", "FALSE"])
const TRUES: ReadonlySet<string> = new Set(["true", "True", "TRUE"])
const NANS: ReadonlySet<string> = new Set([".nan", ".NaN", ".NAN"])
const INT = /^[-+]?[0-9]+$|^0o[0-7]+$|^0x[0-9a-fA-F]+$/
const FLOAT = /^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/
const INFINITY = /^([-+])?(?:\.inf|\.Inf|\.INF)$/

/** The text of a scalar (yaml-ast-parser always sets a string). */
const textOf = (node: YNode): string => (typeof node.value === "string" ? node.value : "")

/** Plain scalars other than strings start with one of these (or are empty): most keys skip the patterns below. */
const TYPED_START = /^(?:$|[-+.~0-9nNtTfF])/

const plainType = (text: string): ScalarType => {
  if (!TYPED_START.test(text)) return TYPE.STRING
  if (NULLS.has(text)) return TYPE.NULL
  if (BOOLS.has(text)) return TYPE.BOOL
  if (INT.test(text)) return TYPE.INT
  if (FLOAT.test(text) || INFINITY.test(text) || NANS.has(text)) return TYPE.FLOAT
  return TYPE.STRING
}

/** yaml-ast-parser `determineScalarType`. */
const scalarType = (node: YNode): ScalarType =>
  node.doubleQuoted === true || node.plainScalar !== true || node.singleQuoted === true
    ? TYPE.STRING
    : plainType(textOf(node))

/** yaml-ast-parser `parseYamlBigInteger`: a number, or a bigint above the safe range. */
const parseInteger = (text: string): number | bigint => {
  const octal = text.startsWith("0o")
  const result = octal ? Number.parseInt(text.slice(2), 8) : Number.parseInt(text)
  return result > Number.MAX_SAFE_INTEGER && !octal ? BigInt(text) : result
}

/** yaml-ast-parser `parseYamlFloat`. */
const parseFloatValue = (text: string): number => {
  if (NANS.has(text)) return Number.NaN
  const infinity = INFINITY.exec(text)
  if (infinity !== null) return infinity[1] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY
  return Number.parseFloat(text)
}

const VALUES: Readonly<Record<ScalarType, (text: string) => unknown>> = {
  [TYPE.NULL]: () => null,
  [TYPE.STRING]: (text) => text,
  [TYPE.BOOL]: (text) => TRUES.has(text),
  [TYPE.INT]: parseInteger,
  [TYPE.FLOAT]: parseFloatValue,
}

/** `@stoplight/yaml` `getScalarValue`: the typed value of a scalar (a bigint for large integers). */
export const scalarValue = (node: YNode): unknown => VALUES[scalarType(node)](textOf(node))

/** The value of a scalar in the data: bigints become numbers (Spectral does not pass `bigInt`). */
export const scalarData = (node: YNode): unknown => {
  const value = scalarValue(node)
  return typeof value === "bigint" ? Number(value) : value
}
