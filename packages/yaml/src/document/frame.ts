// An open collection of `parseDocument`'s composer: its table row and data, its member in the making (a mapping's key
// waits for its value), and what its last entry was, which says where a block collection ends (`ends.ts`). Frames
// are pooled per nesting level, so a document allocates one per level, not one per collection.

/** The last entry was a scalar, an alias or a flow collection: it ends at its line end and the comments yaml attaches. */
export const TAIL_LINE = 0
/** The last entry was a key without a value: it ends at its line end. */
export const TAIL_KEY = 1
/** The last entry was a block scalar or a block collection: it ends where it says. */
export const TAIL_AT = 2
/** The last entry was an empty value: it ends where it is, and the comments after it are its own. */
export const TAIL_EMPTY = 3

/** The collection is a mapping key (a complex key). */
export const ROLE_KEY = 1
/** The collection is the value of a merge key `<<`: merged into its parent when it closes. */
export const ROLE_MERGE = 2

export class Frame {
  /** Its table row; -1 when the collection is not kept (a quiet frame: no rows, data or warnings inside). */
  row = -1
  data: Record<string, unknown> | unknown[] | Map<unknown, unknown> = []
  map = false
  block = false
  quiet = false
  /** A flow pair (`[a: b]`): it spans its key and value. */
  pair = false
  /** Its items are read as nulls (a `!!omap` or `!!pairs` sequence in the JSON model). */
  nulls = false
  role = 0
  start = 0
  /** A block collection's indentation (yaml's: the column of its first entry). */
  indent = 0
  depth = 0
  /** A pending issue whose span is the collection's (a complex key), or -1. */
  issue = -1
  /** The row of its last kept child (-1: none), and how many entries it has. */
  last = -1
  entries = 0
  tail = TAIL_LINE
  tailEnd = 0
  /** In a mapping: a key was read and its value comes next; whether that value is kept; the key and its span. */
  keyed = false
  skip = false
  /** The pending member repeats a key under `duplicateKeys: 'first'`: read (anchors, aliases), not stored. */
  drop = false
  merging = false
  key = ""
  keyStart = 0
  keyEnd = 0
  /** A block collection key's tail kind (-1: the key is not a block collection) and its end with what follows. */
  keyTail = -1
  keyOuter = 0
  /** The key spans of every member by key, once a key repeats (for the related spans of `duplicate-key`). */
  seen: Map<string, number[]> | undefined = undefined
  /** The keys a merge added (a key written later replaces them without being a duplicate). */
  merged: Set<string> | undefined = undefined
  /**
   * With `maps`: the pending member's key in the data and its id (equal keys have equal ids; `key` is then the
   * key's text, which paths find), and the keys of the mapping by id.
   */
  mapKey: unknown = undefined
  id = ""
  label: string | undefined = undefined
  ids: Map<string, unknown> | undefined = undefined

  /** Resets the frame for a new collection. */
  reset(map: boolean, block: boolean, start: number, depth: number): void {
    this.map = map
    this.block = block
    this.start = start
    this.depth = depth
    this.row = -1
    this.quiet = false
    this.pair = false
    this.nulls = false
    this.role = 0
    this.issue = -1
    this.last = -1
    this.entries = 0
    this.tail = TAIL_LINE
    this.keyed = false
    this.skip = false
    this.drop = false
    this.merging = false
    this.seen = undefined
    this.merged = undefined
    this.ids = undefined
  }
}
