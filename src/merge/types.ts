/** Merge records (DD §5.8, Appendix B.3, Appendix C). */
import type { ChangeClass } from '../compare/types.ts';

export type Side = 'base' | 'current' | 'incoming';
export type Take = 'current' | 'incoming' | 'both' | 'base';

export type MgRule =
  | 'MG-001' | 'MG-002' | 'MG-003' | 'MG-004' | 'MG-005' | 'MG-006' | 'MG-007'
  | 'MG-008' | 'MG-009' | 'MG-010' | 'MG-011' | 'MG-012' | 'MG-013';

export interface MergeEvent {
  kind: 'auto' | 'paired' | 'conflict';
  rule?: MgRule;
  file: string;
  identityPath: string;
  /** complete values (JSON) per side; absent side = key missing */
  values?: Partial<Record<Side, unknown>>;
  /** 1-based line range of the marker region in the working file */
  lines?: { start: number; end: number };
  /** free-form detail (e.g. 'insertions-at-same-position', 'text-diff3', 'paired', 'discarded-documentation') */
  detail?: string;
  /** side that made the change for single-side events */
  side?: 'current' | 'incoming';
}

export interface Conflict extends MergeEvent {
  kind: 'conflict';
  rule: MgRule;
  id: string;
  groupId?: string;
  validTakes: Take[];
  classification: Record<'current' | 'incoming', ChangeClass>;
  state: 'open' | 'resolved';
  resolution?: { take?: Take | 'value' | 'done'; valueFile?: string; by?: string };
  /** textual "take both" would duplicate a map key (DD §6.14.7 step 6) */
  bothGivesDuplicateKey?: boolean;
  /** MG-013: the linked node paths whose values the conflict decides */
  nodes?: string[];
  /** MG-010 family: underlying check rule */
  underlying?: string;
  /** related paths (renames, file-level conflicts) */
  related?: string[];
  /** identity path of the marker block (anchor) used by the renderer */
  anchor?: string;
}

export const ABSENT = undefined;
