/**
 * The origin index (AD §11.2 step 3, §14.1 source maps): every pointer of the assembled document maps to the tree file,
 * the file pointer and the line range it came from. Origins are stored where they change (a placed file, an inlined
 * example, a generated container); a lookup walks up to the nearest stored pointer and appends the rest, which is exact
 * because assembly keeps every placed subtree's shape.
 */
import type { SourceRange } from '../report/index.ts';
import { formatPointer, parsePointer, sortCodePoint } from '../util/index.ts';

/** `definition`: the node is written in the file; `generated`: assembly made it (containers, `operationId`). */
export type OriginRole = 'definition' | 'generated';

export interface Origin {
  /** Repository path of the tree file */
  readonly file: string;
  /** File pointer (for a model file it includes the version key) */
  readonly pointer: string;
  readonly role: OriginRole;
  /** 1-based range of the node, or of its nearest ancestor with a range */
  readonly range?: SourceRange;
}

/** Ranges by file and pointer, as `loadTree` recorded them. */
export type RangeLookup = (file: string, pointer: string) => SourceRange | undefined;

export interface OriginIndex {
  /** The origin of an assembled pointer, or `undefined` when no ancestor has one */
  lookup(pointer: string): Origin | undefined;
  /** The stored origins in pointer order */
  entries(): readonly (readonly [string, Origin])[];
}

interface Stored {
  readonly file: string;
  readonly pointer: string;
  readonly role: OriginRole;
}

/** The range of the node, or of its nearest ancestor that has one (pointers are trimmed segment by segment). */
function rangeOf(ranges: RangeLookup, file: string, pointer: string): SourceRange | undefined {
  for (let at = pointer; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) {
    const range = ranges(file, at);
    if (range !== undefined || at === '') return range;
  }
}

function resolve(stored: Stored, rest: readonly string[], ranges: RangeLookup): Origin {
  const role: OriginRole = rest.length === 0 ? stored.role : 'definition';
  const pointer = `${stored.pointer}${formatPointer(rest)}`;
  const range = rangeOf(ranges, stored.file, pointer);
  return { file: stored.file, pointer, role, ...(range === undefined ? {} : { range }) };
}

/** A mutable builder; `freeze` gives the read-only index. */
export class OriginRecorder {
  readonly #stored = new Map<string, Stored>();
  readonly #ranges: RangeLookup;

  constructor(ranges: RangeLookup) {
    this.#ranges = ranges;
  }

  /** Records that the assembled node at `at` is the node at `pointer` of `file`. */
  set(at: string, origin: Stored): void {
    this.#stored.set(at, origin);
  }

  /** Records an origin only where none is recorded yet (generated containers). */
  setDefault(at: string, origin: Stored): void {
    if (!this.#stored.has(at)) this.#stored.set(at, origin);
  }

  freeze(): OriginIndex {
    const stored = new Map(this.#stored);
    const ranges = this.#ranges;
    return {
      lookup: (pointer) => {
        const segments = parsePointer(pointer);
        if (segments === undefined) return undefined;
        for (let length = segments.length; length >= 0; length--) {
          const hit = stored.get(formatPointer(segments.slice(0, length)));
          if (hit !== undefined) return resolve(hit, segments.slice(length), ranges);
        }
        return undefined;
      },
      entries: () =>
        sortCodePoint(stored.entries(), ([pointer]) => pointer).map(
          ([pointer, item]) => [pointer, resolve(item, [], ranges)] as const,
        ),
    };
  }
}
