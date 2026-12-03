/** Types of the per-file semantic merge (AD §12.2). */
import type { RootKind } from '../oas/index.ts';
import type { Json } from '../util/index.ts';

/** The three inputs by role: `current` is the branch being updated, `incoming` the other side (AD §12.2). */
export type Side = 'base' | 'current' | 'incoming';

/** How open conflicts are decided while building one variant: by a side, or `inner` (the base value, no markers). */
export type Policy = Side | 'inner';

/** Rules a file merge reports as conflicts (AD §12.7). */
export type ConflictRule = 'MG-001' | 'MG-002' | 'MG-003' | 'MG-006' | 'MG-007' | 'MG-013';

/** A node's value on each side; a missing member means the node is absent on that side. */
export type SideValues = {
  readonly base?: Json;
  readonly current?: Json;
  readonly incoming?: Json;
};

/** One open conflict of a file merge. */
export interface Conflict {
  readonly rule: ConflictRule;
  /** Identity path of the conflicting node (JSON Pointer with identity selectors for array elements) */
  readonly path: string;
  /** Identity path of the node whose canonical block the markers surround */
  readonly anchor: string;
  readonly values: SideValues;
  /** Derived content (versions, history entries, version fragments): resolved by `aspec rebase`, never by hand */
  readonly derived: boolean;
  /** MG-013: the linked nodes decided together */
  readonly nodes?: readonly string[];
  /** What clashed: a linked-pair kind, or a comment slot */
  readonly detail?: string;
}

/** Automatic decisions worth reviewing (MG-011). */
export type EventDetail = 'text-diff3' | 'comment-diff3' | 'insertions-at-same-position' | 'paired';

export interface MergeEvent {
  readonly path: string;
  readonly detail: EventDetail;
  /** The side whose element was paired with a base element */
  readonly side?: 'current' | 'incoming';
  readonly values?: SideValues;
}

/** What a file is for the merge: its context root and whether it carries the generated-file header. */
export interface FileKindInfo {
  readonly root: RootKind;
  readonly generated: boolean;
}

/** Why the semantic merge handed the file to the line merge (MG-009). */
export type FallbackReason = 'parse' | 'markers' | 'internal';

/** Line span (1-based, inclusive) of a marker region in the written file. */
export type LineSpan = {
  readonly start: number;
  readonly end: number;
};

/** A conflict with its place in the written file. */
export interface RenderedConflict extends Conflict {
  readonly lines: LineSpan;
}
