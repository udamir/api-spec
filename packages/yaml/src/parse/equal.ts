// Node equality for mapping keys read as `Map` keys (YAML 1.2, 3.2.1.3): two keys are equal when they have the same
// kind and content, collections recursively (a mapping regardless of its key order). Scalars compare as `Map` keys
// do (SameValueZero: an integer and a float of the same value are one number in JavaScript). A collection gets a
// canonical id: its children's ids (a scalar's typed text, a collection's id) in order, or sorted for a mapping,
// interned to a number, so equal collections get equal ids, each collection's id is computed once and nesting costs
// no call stack. A collection that contains itself, or one still being read, is equal only to itself.

/* oxlint-disable typescript/no-unsafe-type-assertion -- the stack holds collections */

type Collection = unknown[] | Map<unknown, unknown>

const isCollection = (value: unknown): value is Collection => typeof value === "object" && value !== null

/** A scalar's id: its type and text. */
const scalarId = (value: unknown): string => {
  if (typeof value === "string") return JSON.stringify(value)
  if (typeof value === "number") return Object.is(value, -0) ? "0" : String(value)
  return String(value)
}

export class KeyEquality {
  /** The ids of the collections met so far. */
  readonly #ids = new WeakMap<object, string>()
  readonly #interned = new Map<string, string>()
  /** Collections still being read: their content may change, so they are equal only to themselves. */
  readonly open = new WeakSet<object>()
  #unique = 0

  /** The id of a key: equal ids for equal keys. */
  id(value: unknown): string {
    if (!isCollection(value)) return scalarId(value)
    const known = this.#ids.get(value)
    if (known !== undefined) return known
    const stack: Collection[] = [value]
    const visiting = new Set<object>()
    while (stack.length > 0) {
      const node = stack[stack.length - 1] as Collection
      if (this.#ids.has(node)) {
        stack.pop()
        continue
      }
      if (this.open.has(node)) {
        this.#ids.set(node, `@${this.#unique++}`)
        stack.pop()
        continue
      }
      stack.pop()
      if (visiting.has(node)) this.#ids.set(node, this.#intern(node))
      else this.#visit(node, stack, visiting)
    }
    return this.#ids.get(value) as string
  }

  /**
   * Visits a collection: its children without an id are pushed above it, to get theirs first; a child on the path
   * to it (a cycle) makes it equal only to itself.
   */
  #visit(node: Collection, stack: Collection[], visiting: Set<object>): void {
    visiting.add(node)
    const pending: Collection[] = []
    for (const child of children(node)) {
      if (!isCollection(child) || this.#ids.has(child)) continue
      if (visiting.has(child)) {
        this.#ids.set(node, `@${this.#unique++}`)
        return
      }
      pending.push(child)
    }
    stack.push(node)
    for (const child of pending) stack.push(child)
  }

  /** A collection's id from its children's ids (all known). */
  #intern(node: Collection): string {
    let text: string
    if (Array.isArray(node)) text = `[${node.map((item) => this.#child(item)).join(",")}]`
    else {
      const members: string[] = []
      for (const [key, value] of node) members.push(`${this.#child(key)}:${this.#child(value)}`)
      text = `{${members.sort().join(",")}}`
    }
    let id = this.#interned.get(text)
    if (id === undefined) this.#interned.set(text, (id = `#${this.#interned.size}`))
    return id
  }

  /** A child's id: a scalar's, a collection's known one (or its own, when it is not known: a cycle). */
  #child(value: unknown): string {
    if (!isCollection(value)) return scalarId(value)
    return this.#ids.get(value) ?? `@${this.#unique++}`
  }
}

/** A collection's children: a sequence's items, a mapping's keys and values. */
const children = (node: Collection): Iterable<unknown> => {
  if (Array.isArray(node)) return node
  const all: unknown[] = []
  for (const [key, value] of node) all.push(key, value)
  return all
}
