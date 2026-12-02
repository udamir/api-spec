/**
 * Placeholder of the git merge driver (`aspec-merge-file`, AD §12.2) until the merge module lands: it refuses to merge,
 * so git falls back to a conflict instead of a silent wrong result. The driver exits only 0 or 1 (AD §16.7).
 */

export const DRIVER_UNAVAILABLE =
  'aspec-merge-file: the semantic merge driver is not available in this build; the file is left as a conflict for manual resolution.\n';

/** Writes the refusal and returns exit code 1 (git keeps the conflict). */
export function mergeDriverPlaceholder(writeError: (text: string) => void): number {
  writeError(DRIVER_UNAVAILABLE);
  return 1;
}
