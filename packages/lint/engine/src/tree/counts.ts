/** A multiset of objects: how many open levels of the walk hold each (an object can be open at two levels). */
export class Counts {
  readonly #counts = new Map<object, number>()

  has(value: object): boolean {
    return this.#counts.has(value)
  }

  /** How many times the object is in. */
  count(value: object): number {
    return this.#counts.get(value) ?? 0
  }

  get empty(): boolean {
    return this.#counts.size === 0
  }

  add(value: object): void {
    this.#counts.set(value, (this.#counts.get(value) ?? 0) + 1)
  }

  delete(value: object): void {
    const count = this.#counts.get(value) ?? 0
    if (count > 1) this.#counts.set(value, count - 1)
    else this.#counts.delete(value)
  }
}

/** The open containers of a walk, and how many of them are probes (objects some `$ref`'s pointer reaches). */
export class OpenObjects extends Counts {
  readonly #probes = new Set<object>()
  /** Open levels whose container is a probe. */
  probesOpen = 0

  override add(value: object): void {
    super.add(value)
    if (this.#probes.has(value)) this.probesOpen++
  }

  override delete(value: object): void {
    if (this.#probes.has(value) && this.has(value)) this.probesOpen--
    super.delete(value)
  }

  /** Marks an object as a probe (counting the levels that hold it already). */
  probe(value: object): void {
    if (this.#probes.has(value)) return
    this.#probes.add(value)
    this.probesOpen += this.count(value)
  }
}
