/**
 * The text fallback (AD §12.2 step 1, MG-009): when a side does not parse or holds conflict markers, the file is merged
 * line by line by `git merge-file` (through `vcs`), in role order with role labels; without git, the same merge runs
 * in process (node-diff3). The inner driver never writes markers: overlapping lines keep the base.
 */
import { runGit, text } from '../vcs/index.ts';
import { lineMerge, type LineMergeResult } from './text.ts';

export interface FallbackInput {
  /** Directory git runs in */
  readonly cwd: string;
  /** The files of the three roles */
  readonly files: { readonly base: string; readonly current: string; readonly incoming: string };
  /** Their texts (for the in-process merge) */
  readonly texts: { readonly base: string; readonly current: string; readonly incoming: string };
  readonly markerSize: number;
  readonly inner: boolean;
  /** git executable (tests) */
  readonly git?: string;
}

/** `git merge-file` exits with the number of conflicts (at most 127); other codes are failures. */
const CONFLICT_COUNTS: readonly number[] = Array.from({ length: 127 }, (_value, index) => index + 1);

/** The line merge of a file that the semantic merge could not handle. */
export async function fallbackMerge(input: FallbackInput): Promise<LineMergeResult> {
  if (input.inner) return lineMerge(input.texts, { size: input.markerSize }, true);
  const { base, current, incoming } = input.files;
  const args = ['merge-file', '-p', '--diff3', `--marker-size=${input.markerSize}`];
  try {
    const output = await runGit(
      { cwd: input.cwd, ...(input.git === undefined ? {} : { binary: input.git }) },
      [...args, '-L', 'current', '-L', 'base', '-L', 'incoming', current, base, incoming],
      { okExitCodes: CONFLICT_COUNTS },
    );
    return { text: text(output), clean: output.exitCode === 0 };
  } catch {
    return lineMerge(input.texts, { size: input.markerSize }, false);
  }
}
