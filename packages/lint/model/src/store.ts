// What a model keeps: nodes in crawl order, the index by kind, the memo of visited (value, kind, state), the
// reference collector, and caches of resolved pointers and positional rules.

import { fromPointer, getPath, getProp, hasOwn, isObjectLike, toPointer, type JsonPath } from "@api-spec/lint-core"
import type { Node } from "./node.ts"
import { type NodeHost } from "./node.ts"
import { ReferenceCollector } from "./references.ts"
import type { KindRule } from "@api-spec/lint-kinds"

/** A resolved local reference: the target value, its path, and the object it is a member of. */
export interface Resolved {
  readonly value: unknown
  readonly path: JsonPath
  readonly container: unknown
}

const EMPTY: readonly Node[] = []
const MAX_CHAIN = 64

/**
 * The `$ref` of a reference object, or undefined. With `siblings` (JSON Schema 2019-09+ positions) a `$ref` next to
 * other keywords is an applicator of a schema, not a reference.
 */
export const refOf = (value: unknown, siblings: boolean): string | undefined => {
  const ref = getProp(value, "$ref")
  if (typeof ref !== "string") return undefined
  if (siblings && isObjectLike(value))
    for (const key in value) if (key !== "$ref" && hasOwn(value, key)) return undefined
  return ref
}

/** The rule of a child position: the exact rule of `key`, else the rule of every member. */
export const childRule = (rule: KindRule, key: string): KindRule | undefined =>
  rule.children.get(key) ?? (rule.anySkipsExtensions && key.startsWith("x-") ? undefined : rule.any)

/** The rule a position uses for `value`: the selector's choice, then the array variant. */
export const settle = (rule: KindRule, value: unknown, container: unknown): KindRule | undefined => {
  const picked = rule.select === undefined ? rule : rule.select(value, container)
  if (picked?.onArray !== undefined && Array.isArray(value)) return picked.onArray
  return picked
}

export class ModelStore {
  readonly nodes: Node[] = []
  readonly index = new Map<string, Node[]>()
  readonly memo = new Map<object, Node>()
  readonly refs = new ReferenceCollector()
  private readonly resolved = new Map<string, Resolved | null>()
  private readonly positional = new Map<string, KindRule | null>()

  readonly data: unknown
  readonly tree: KindRule | undefined
  readonly host: NodeHost

  constructor(data: unknown, tree: KindRule | undefined, host: NodeHost) {
    this.data = data
    this.tree = tree
    this.host = host
  }

  add(node: Node): void {
    node.ordinal = this.nodes.length
    this.nodes.push(node)
    this.indexAs(node.kind, node)
    for (const label of node.canonical) this.indexAs(label, node)
    if (!isObjectLike(node.value)) return
    const head = this.memo.get(node.value)
    if (head === undefined) {
      this.memo.set(node.value, node)
      node.first = node
    } else {
      node.next = head.next
      node.first = head
      head.next = node
    }
  }

  byKind(kind: string): readonly Node[] {
    return this.index.get(kind) ?? EMPTY
  }

  /** The node of `value` with `kind` and crawl `state`, if visited. */
  find(value: object, kind: string, state: number): Node | undefined {
    for (
      let node: Node | null | undefined = this.memo.get(value);
      node !== undefined && node !== null;
      node = node.next
    )
      if (node.kind === kind && node.state === state) return node
    return undefined
  }

  /** The node of `value` whose parent node is `parent` (a child of `parent` written at `value`). */
  childOf(parent: Node, value: unknown): Node | undefined {
    if (!isObjectLike(value)) return undefined
    for (
      let node: Node | null | undefined = this.memo.get(value);
      node !== undefined && node !== null;
      node = node.next
    )
      if (node.parentNode === parent) return node
    return undefined
  }

  /** The first node visited at `value` (its written position for ProtoAPI, where nothing is dereferenced). */
  first(value: unknown): Node | undefined {
    return isObjectLike(value) ? this.memo.get(value) : undefined
  }

  /** Resolves a local reference, following reference chains as references of `rule`; null when unresolvable. */
  resolve(ref: string, rule: KindRule | undefined): Resolved | null {
    const siblings = rule?.refSiblings === true
    const cacheKey = `${siblings ? 1 : 0}${ref}`
    let result = this.resolved.get(cacheKey)
    if (result === undefined) {
      result = this.resolveChain(ref, siblings)
      this.resolved.set(cacheKey, result)
    }
    return result
  }

  private resolveChain(ref: string, siblings: boolean): Resolved | null {
    let current: string | undefined = ref
    for (let step = 0; step < MAX_CHAIN && current?.startsWith("#"); step++) {
      const path: JsonPath = fromPointer(current)
      const value = getPath(this.data, path)
      if (value === undefined) return null
      current = refOf(value, siblings)
      if (current === undefined) return { value, path, container: getPath(this.data, path.slice(0, -1)) }
    }
    return null
  }

  /** The rule of the position at `path` in the tree, or null when the path is not a model position. */
  positionalRule(path: JsonPath): KindRule | null {
    const key = toPointer(path)
    let result = this.positional.get(key)
    if (result === undefined) {
      result = this.walk(path)
      this.positional.set(key, result)
    }
    return result
  }

  private walk(path: JsonPath): KindRule | null {
    let rule = this.tree
    let value = this.data
    let container: unknown = undefined
    for (const segment of path) {
      const settled = rule === undefined ? undefined : settle(rule, value, container)
      rule = settled === undefined ? undefined : childRule(settled, String(segment))
      container = value
      value = getProp(value, segment)
    }
    return (rule === undefined ? undefined : settle(rule, value, container)) ?? null
  }

  private indexAs(kind: string, node: Node): void {
    const list = this.index.get(kind)
    if (list === undefined) this.index.set(kind, [node])
    else list.push(node)
  }
}
