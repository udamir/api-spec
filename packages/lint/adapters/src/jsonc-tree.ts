// The `parseTree` visitor of `@stoplight/json` 3.21.7 (Apache-2.0, Stoplight): the node tree that
// `getLocationForJsonPath` reads, the data with Spectral's key order, and duplicate-key diagnostics.

import { itemAt } from "@api-spec/lint-core"
import type { JsonPath, Range, Segment } from "@api-spec/lint-core"
import type { RawDiagnostic } from "./diagnostics.ts"
import { OrderedObject } from "./ordered.ts"

export type JsoncNodeType = "object" | "array" | "property" | "string" | "number" | "boolean" | "null"

export interface JsoncNode {
  readonly type: JsoncNodeType
  readonly offset: number
  /** The parent node; the synthetic root is its own parent. */
  parent: JsoncNode
  readonly children: JsoncNode[]
  readonly value?: unknown
  range: Range | undefined
}

/** The token the visitor is called at. */
export interface TokenInfo {
  readonly tokenOffset: number
  readonly tokenLength: number
  readonly tokenLine: number
  readonly tokenCharacter: number
}

type Container = unknown[] | OrderedObject

const tokenRange = (token: TokenInfo): Range => ({
  start: { line: token.tokenLine, character: token.tokenCharacter },
  end: { line: token.tokenLine, character: token.tokenCharacter + token.tokenLength },
})

const literalType = (value: unknown): JsoncNodeType => {
  if (typeof value === "boolean") return "boolean"
  if (typeof value === "number") return "number"
  return typeof value === "string" ? "string" : "null"
}

const isRoot = (node: JsoncNode): boolean => node.parent === node

/** `getJsonPath` of `@stoplight/json`, for a property node. */
const pathOf = (property: JsoncNode): JsonPath => {
  const path: Segment[] = []
  for (let current = property; !isRoot(current); current = current.parent) {
    if (current.type === "property") path.unshift(String(itemAt(current.children, 0).value))
    const parent = current.parent
    if (parent.type === "array" && !isRoot(parent)) path.unshift(parent.children.indexOf(current))
  }
  return path
}

const pop = <T>(stack: T[]): T => {
  const top = itemAt(stack, stack.length - 1)
  stack.length--
  return top
}

/** The synthetic root array of `parseTree`. */
class RootNode implements JsoncNode {
  readonly type = "array"
  readonly offset = -1
  parent: JsoncNode = this
  readonly children: JsoncNode[] = []
  range: Range | undefined = undefined
}

export class JsoncTree {
  readonly orders = new WeakMap<object, readonly string[]>()
  #node: JsoncNode = new RootNode()
  #key: string | null = null
  /** The synthetic root array of the data. */
  readonly #values: unknown[] = []
  #container: Container = this.#values
  readonly #containers: Container[] = []
  readonly #keys = new WeakMap<JsoncNode, string[]>()
  size = 0
  hasRefs = false

  /** The parsed value: the first value of the root array. */
  get data(): unknown {
    return this.#values[0]
  }

  /** The tree's root: the first child of the node that is current at the end (normally the synthetic root). */
  get ast(): JsoncNode | undefined {
    return this.#node.children[0]
  }

  #add(node: JsoncNode): JsoncNode {
    this.#node.children.push(node)
    return node
  }

  #store(value: unknown): void {
    const container = this.#container
    if (Array.isArray(container)) container.push(value)
    // a value without a key in an object cannot follow from the parser; jsonc-parser drops it, as here
    else if (this.#key !== null) container.assign(this.#key, value)
  }

  /** Closes a property that a value or comma ends (`l` in `parseTree`). */
  #closeProperty(): void {
    if (this.#node.type === "property") this.#node = this.#node.parent
  }

  begin(type: "object" | "array", token: TokenInfo): void {
    this.#node = this.#add({
      type,
      offset: token.tokenOffset,
      parent: this.#node,
      children: [],
      range: tokenRange(token),
    })
    if (type === "object") this.#keys.set(this.#node, [])
    const container: Container = type === "object" ? new OrderedObject() : []
    this.#store(container instanceof OrderedObject ? container.out : container)
    this.#containers.push(this.#container)
    this.#container = container
    this.#key = null
    this.size++
  }

  end(token: TokenInfo): void {
    const node = this.#node
    if (node.type === "object") this.#keys.delete(node)
    if (node.range !== undefined) {
      node.range = { start: node.range.start, end: tokenRange(token).end }
    }
    this.#node = node.parent
    this.#closeProperty()
    const container = this.#container
    if (container instanceof OrderedObject) container.finish(this.orders)
    this.#container = pop(this.#containers)
  }

  property(key: string, token: TokenInfo, diagnostics: RawDiagnostic[]): void {
    const property = this.#add({
      type: "property",
      offset: token.tokenOffset,
      parent: this.#node,
      children: [],
      range: undefined,
    })
    // `@stoplight/json` leaves the key without a range; it is the key's location here (key ranges, `locateKey`)
    property.children.push({
      type: "string",
      value: key,
      offset: token.tokenOffset,
      parent: property,
      children: [],
      range: tokenRange(token),
    })
    this.#node = property
    const keys = this.#keys.get(property.parent)
    if (keys !== undefined && keys.includes(key)) {
      diagnostics.push({
        code: 20,
        message: "DuplicateKey",
        severity: 0,
        path: pathOf(property),
        range: tokenRange(token),
      })
    } else keys?.push(key)
    if (this.#container instanceof OrderedObject) this.#container.moveToEnd(key)
    if (key === "$ref") this.hasRefs = true
    this.#key = key
  }

  literal(value: unknown, token: TokenInfo): void {
    this.#add({
      type: literalType(value),
      offset: token.tokenOffset,
      parent: this.#node,
      children: [],
      value,
      range: tokenRange(token),
    })
    this.#closeProperty()
    this.#store(value)
    this.size++
  }

  /** A comma closes the current property. */
  comma(): void {
    this.#closeProperty()
  }
}
