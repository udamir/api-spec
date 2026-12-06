// An element read where the index is known to be in range (no `undefined` to handle).

/** `items[index]` for an index below the length. */
export const at = <T>(items: ArrayLike<T>, index: number): T =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- callers pass an index below the length
  items[index] as T
