// The syntax tree: the node shapes of `@stoplight/yaml-ast-parser` 0.0.50 (`yamlAST.ts`) as one class, so every
// access to a node is monomorphic. Only what a consumer can observe is kept: no `errors` array per node, no
// `rawValue`, no comments. A slot can also hold what an explicit tag's constructor returned (`[]`, `{}`, a RegExp,
// `""`, `undefined`), as yaml-ast-parser stores it; such values have no `kind`, and consumers treat them as it does.

/** Node kinds (yaml-ast-parser's `Kind`). */
export const KIND = { SCALAR: 0, MAPPING: 1, MAP: 2, SEQ: 3, ANCHOR_REF: 4, INCLUDE_REF: 5 } as const

/**
 * Scalar style bits: the style, and what implicit resolution found for a plain scalar's text (`RESOLVED`: it ran;
 * `NULL_VALUE`: the null type, yaml-ast-parser's `valueObject === null`; `BOOL_VALUE`: the bool type). Bits 16 and
 * 32 are an alias node's (self-reference.ts).
 */
export const STYLE = { PLAIN: 1, SINGLE: 2, DOUBLE: 4, NULL_VALUE: 8, RESOLVED: 64, BOOL_VALUE: 128 } as const

/**
 * A node of the syntax tree, as yaml-ast-parser's node of the same kind. A slot of the tree can also hold a value an
 * explicit tag constructed in place of a node (`[]`, `{}`, `""`, a RegExp, `undefined`, as yaml-ast-parser stores
 * it), which has none of these members.
 */
export interface YamlNode {
  /** One of `KIND`. */
  readonly kind?: number
  /** Offset of the node's first character in the text (after a byte order mark, which the parser drops). */
  readonly start?: number
  /** Offset after the node's last character (a block scalar: its last non-blank character). */
  readonly end?: number
  /** The node this one is in (a map's mapping, a mapping's key or value, a sequence's item), null for the root. */
  readonly parent?: YamlNode | null
  /** A scalar's text, a mapping's value node, an alias's target node (undefined for an unknown anchor). */
  readonly value?: unknown
  /** A mapping's key node. */
  readonly key?: unknown
  /** A map's mappings or a sequence's items (an empty item is null). */
  readonly children?: unknown[] | null
  /** The anchor on the node (`&name`). */
  readonly anchor?: string | undefined
  /** An alias's anchor name (`*name`). */
  readonly ref?: string | undefined
  /** Scalar style bits: 1 plain, 2 single-quoted, 4 double-quoted, 8 a plain null (other bits are internal). */
  readonly style?: number
}

/** The children of a node that has none (never written to). */
const NO_CHILDREN: unknown[] = []

export class AstNode implements YamlNode {
  kind: number
  start: number
  end: number
  parent: AstNode | null = null
  value: unknown
  key: unknown = null
  children: unknown[] = NO_CHILDREN
  anchor: string | undefined = undefined
  ref = ""
  style = 0

  constructor(kind: number, start: number, end: number, value: unknown) {
    this.kind = kind
    this.start = start
    this.end = end
    this.value = value
  }
}

/** A map or sequence node with its (empty) children. */
export const withChildren = (node: AstNode): AstNode => {
  node.children = []
  return node
}

/** `newScalar()`: an empty scalar without positions. */
export const newScalar = (): AstNode => new AstNode(KIND.SCALAR, -1, -1, "")

/** `newItems()`. */
export const newItems = (): AstNode => withChildren(new AstNode(KIND.SEQ, -1, -1, undefined))

/** `newMap()`. */
export const newMap = (): AstNode => withChildren(new AstNode(KIND.MAP, -1, -1, undefined))

/** `newAnchorRef(name, start, end, target)`. */
export const newAnchorRef = (name: string, start: number, end: number, target: unknown): AstNode => {
  const node = new AstNode(KIND.ANCHOR_REF, start, end, target)
  node.ref = name
  return node
}

/**
 * A position as yaml-ast-parser stores it: a number, or `undefined` (or NaN) where it copied one from a value an
 * explicit tag constructed. Consumers read it as JavaScript does (an undefined offset becomes NaN in arithmetic).
 */
export const asOffset = (position: number | undefined): number =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- yaml-ast-parser keeps undefined positions as is
  position as number

/** `node.startPosition` of yaml-ast-parser for a value that is not null: a constructed value has none. */
export const startOf = (node: unknown): number | undefined => (node instanceof AstNode ? node.start : undefined)

/** `node.endPosition` of yaml-ast-parser for a value that is not null: a constructed value has none. */
export const endOf = (node: unknown): number | undefined => (node instanceof AstNode ? node.end : undefined)

/** A scalar's text so far. */
export const textOf = (node: YamlNode): string => String(node.value)

/** `scalar.value += text`. */
export const appendText = (scalar: AstNode, text: string): void => {
  scalar.value = textOf(scalar) + text
}

/**
 * `object.name = value` as strict-mode JavaScript does it, for a slot that may hold a constructed value: an object
 * gets the member, a primitive throws the engine's TypeError (yaml-ast-parser throws there too). `name` is the
 * member as yaml-ast-parser names it.
 */
export const setForeign = (target: unknown, name: string, value: unknown): void => {
  if (target === null || target === undefined) {
    throw new TypeError(`Cannot set properties of ${target === null ? "null" : "undefined"} (setting '${name}')`)
  }
  // only `!!str` constructs a primitive (the empty string)
  if (typeof target === "string") throw new TypeError(`Cannot create property '${name}' on string '${target}'`)
  Reflect.set(Object(target), name, value)
}

/** `target.parent = parent`. */
export const setParent = (target: unknown, parent: AstNode | null): void => {
  if (target instanceof AstNode) target.parent = parent
  else setForeign(target, "parent", parent)
}

/** `target.anchorId = anchor`. */
export const setAnchor = (target: unknown, anchor: string): void => {
  if (target instanceof AstNode) target.anchor = anchor
  else setForeign(target, "anchorId", anchor)
}

/** `x + 1` as JavaScript computes it for a position that may be missing (`undefined + 1` is NaN). */
export const plusOne = (position: number | undefined): number => (position === undefined ? Number.NaN : position + 1)

/** `newMapping(key, value)`: positions from the key and the value, as yaml-ast-parser computes them. */
export const newMapping = (key: unknown, value: unknown): AstNode => {
  const end = value ? endOf(value) : plusOne(endOf(key))
  const node = new AstNode(KIND.MAPPING, asOffset(startOf(key)), asOffset(end), value)
  node.key = key
  return node
}

/** `items[index]` of an index known to be in range. */
export const itemAt = <T>(items: ArrayLike<T>, index: number): T =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- callers pass an index below the length
  items[index] as T
