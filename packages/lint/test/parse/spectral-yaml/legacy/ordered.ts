// e0d0fb4 copy (test oracle): `@stoplight/yaml` semantics over yaml-ast-parser's tree, as @api-spec/lint's adapters
// implemented them before the loader of `src/parse/spectral-yaml/`; the locator reports offsets instead of line ranges.

// Plain objects that remember the key order of Spectral's ordered-object proxies (`@stoplight/ordered-object-literal`)
// where it differs from `Object.keys`: array-index keys stay in source order, and a repeated key moves to the end.

import { hasOwn, setOwn } from "./core.ts"

/** True for a key that `Object.keys` lists before the string keys (an array index). */
export const isIndexKey = (key: string): boolean => {
  const first = key.charCodeAt(0)
  return first >= 48 && first <= 57 && /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < 4_294_967_295
}

/** An object under construction; `order` is materialized only once it differs from `Object.keys`. */
export class OrderedObject {
  readonly out: Record<string, unknown> = {}
  order: string[] | undefined

  /** Sets a member the way a proxy `set` does: a new key goes last, an existing one keeps its place. */
  assign(key: string, value: unknown): void {
    if (!hasOwn(this.out, key)) {
      if (this.order === undefined && isIndexKey(key)) this.order = Object.keys(this.out)
      this.order?.push(key)
    }
    setOwn(this.out, key, value)
  }

  /** Moves an existing key to the end (`pushKey` of `@stoplight/yaml`, `swapKey` of `@stoplight/json`). */
  moveToEnd(key: string): void {
    if (!hasOwn(this.out, key)) return
    this.order ??= Object.keys(this.out)
    this.order.splice(this.order.indexOf(key), 1)
    this.order.push(key)
  }

  /** Records the order of the finished object when it differs from `Object.keys`. */
  finish(orders: WeakMap<object, readonly string[]>): Record<string, unknown> {
    if (this.order !== undefined) orders.set(this.out, this.order)
    return this.out
  }
}

/** Keys in source order of a parsed object, or `undefined` for a non-object. */
export const keysOf = (value: unknown, orders: WeakMap<object, readonly string[]>): readonly string[] | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  return orders.get(value) ?? Object.keys(value)
}
