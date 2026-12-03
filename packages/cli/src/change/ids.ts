/**
 * Conflict ids (AD §9.7 step 4, §12.3): the first 12 hex digits of the SHA-256 of the conflict kind (its rule), the
 * file and the identity path, so a repeated rebase that meets the same conflict gives it the same id. A second conflict
 * with the same three gets an ordinal.
 */
import { canonicalJson, sha256 } from '../util/index.ts';
import type { PendingConflict } from './types.ts';

export const CONFLICT_ID_LENGTH = 12;

export function conflictId(conflict: Pick<PendingConflict, 'kind' | 'file' | 'path'>, ordinal?: number): string {
  const parts = [conflict.kind, conflict.file, conflict.path, ...(ordinal === undefined ? [] : [ordinal])];
  return sha256(canonicalJson(parts)).slice(0, CONFLICT_ID_LENGTH);
}
