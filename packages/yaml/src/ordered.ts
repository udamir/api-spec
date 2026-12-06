// A map under construction with the key order of Spectral's ordered-object proxies (`@stoplight/ordered-object-
// literal`), as `@stoplight/yaml` fills them: array-index keys stay in source order, an explicit key always ends up
// last (`pushKey`), keys merged from `<<` keep their place. The object itself is a plain object; its order is
// recorded only where it differs from `Object.keys`. Moving a key to the end restamps it instead of splicing an
// array, so repeated keys cost constant time; the order is sorted by stamp once, when the map is finished.

const hasOwn = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key)

/** `target[key] = value`, as an own member also for `__proto__`. */
const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  if (key === "__proto__")
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  else target[key] = value
}

/** True for a key that `Object.keys` lists before the string keys (an array index). */
export const isIndexKey = (key: string): boolean => {
  const first = key.charCodeAt(0)
  return first >= 48 && first <= 57 && /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < 4_294_967_295
}

export class MapBuilder {
  out: Record<string, unknown> = {}
  /** The stamp of each key once the order differs from insertion order; insertion order until then. */
  stamps: Map<string, number> | undefined = undefined
  next = 0
  /** The explicit keys so far, once a merge added keys (merged keys are not duplicates). */
  seen: Set<string> | undefined = undefined

  reset(): void {
    this.out = {}
    this.stamps = undefined
    this.next = 0
    this.seen = undefined
  }

  /** Whether the map has the key already (an explicit or a merged one). */
  has(key: string): boolean {
    return hasOwn(this.out, key)
  }

  /** `has`'s answer as a duplicate: merged keys are not duplicates of an explicit key. */
  isDuplicate(key: string, exists: boolean): boolean {
    return this.seen === undefined ? exists : this.seen.has(key)
  }

  /**
   * `container[key] = value` then `pushKey`: an explicit key always ends up last. `exists`: `has(key)` before the
   * value was walked (the walk of a value cannot change this map).
   */
  setExplicit(key: string, value: unknown, exists: boolean): void {
    this.seen?.add(key)
    if (exists) this.#restamp(key)
    else this.#added(key)
    setOwn(this.out, key, value)
  }

  /** `Object.assign(container, reduced)`. */
  merge(entries: readonly (readonly [string, unknown])[]): void {
    this.seen ??= new Set(Object.keys(this.out))
    for (const [key, value] of entries) this.#assign(key, value)
  }

  /** The finished object; its key order recorded in `orders` when it differs from `Object.keys`. */
  finish(orders: WeakMap<object, readonly string[]>): Record<string, unknown> {
    const stamps = this.stamps
    if (stamps !== undefined) {
      const entries = [...stamps]
      entries.sort((a, b) => a[1] - b[1])
      orders.set(
        this.out,
        entries.map(([key]) => key),
      )
    }
    return this.out
  }

  /** A proxy `set`: a new key goes last, an existing one keeps its place. */
  #assign(key: string, value: unknown): void {
    if (!hasOwn(this.out, key)) this.#added(key)
    setOwn(this.out, key, value)
  }

  /** A key the map did not have: the order starts with the first index key (which `Object.keys` would move). */
  #added(key: string): void {
    if (this.stamps === undefined) {
      if (!isIndexKey(key)) return
      this.#startOrder()
    }
    this.stamps?.set(key, this.next++)
  }

  /** `pushKey` of an existing key: it moves to the end. */
  #restamp(key: string): void {
    if (this.stamps === undefined) this.#startOrder()
    this.stamps?.set(key, this.next++)
  }

  /** The order so far is the insertion order, which is `Object.keys` while no index key was added. */
  #startOrder(): void {
    const stamps = new Map<string, number>()
    for (const key of Object.keys(this.out)) stamps.set(key, this.next++)
    this.stamps = stamps
  }
}

/** Keys in source order of a parsed object, or `undefined` for a non-object. */
export const keysOf = (value: unknown, orders: WeakMap<object, readonly string[]>): readonly string[] | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  return orders.get(value) ?? Object.keys(value)
}
