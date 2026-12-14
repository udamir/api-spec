// The few @api-spec/lint-core helpers the e0d0fb4 YAML walk and locator used (test oracle only).

export type Segment = string | number
export type JsonPath = Segment[]
export type SeverityNumber = 0 | 1 | 2 | 3

export const hasOwn = (value: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(value, key)

export const setOwn = <T>(target: Record<string, T>, key: string, value: T): void => {
  if (key === "__proto__")
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  else target[key] = value
}

export const itemAt = <T>(items: ArrayLike<T>, index: number): T => {
  if (index < 0 || index >= items.length) throw new RangeError(`Index ${index} is outside 0..${items.length - 1}`)
  return items[index] as T
}

/** Offsets in place of the line index's ranges: the oracle locator reports offsets. */
export interface Offsets {
  readonly start: number
  readonly end: number
}
export class OffsetIndex {
  readonly #secondLine: number
  constructor(text: string) {
    const end = text.indexOf("\n")
    this.#secondLine = end === -1 ? text.length + 1 : end + 1
  }
  range(start: number, end: number): Offsets {
    return { start, end }
  }
  lineMapEntry(_line: 0): number {
    return this.#secondLine
  }
}
