// Indexed access for code that has already checked the bounds, so `noUncheckedIndexedAccess` needs no fallback.

/** Item at `index`; throws a RangeError when the index is outside the list (a programming error). */
export const itemAt = <T>(items: ArrayLike<T>, index: number): T => {
  if (index < 0 || index >= items.length) throw new RangeError(`Index ${index} is outside 0..${items.length - 1}`)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the bounds are checked on the line above
  return items[index] as T
}
