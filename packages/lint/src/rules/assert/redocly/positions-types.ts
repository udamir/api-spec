// The placement of a Redocly node type on fast-lint's model (`positions.ts`). Types only.

export interface TypePosition {
  /** Model kinds that are the subject, or that hold it when `members` is given. */
  readonly kinds: readonly string[]
  /** Paths below the holder (alternatives); a last `*` stands for every item of the list or map there. */
  readonly members?: readonly (readonly string[])[]
  /** The model node's key (of the subject, or of its holder) is one of these (a kind split by key). */
  readonly keys?: readonly string[]
  /** The member's value decides its type (Redocly's function types): only values it accepts. */
  readonly accepts?: (value: unknown) => boolean
}

export type TypeTable = Readonly<Record<string, TypePosition>>
