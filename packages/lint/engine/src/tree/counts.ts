/** A multiset of objects: how many open levels of the walk hold each (an object can be open at two levels). */
export class Counts {
  readonly #counts = new Map<object, number>()

  has(value: object): boolean {
    return this.#counts.has(value)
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
