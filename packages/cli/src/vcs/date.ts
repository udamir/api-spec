/**
 * The reference date (AD §4.6): lint exceptions expire on a date, so the date comes from the input, never the clock,
 * whenever there is an input: `--as-of`; else the committer date of HEAD (for a merge commit, the latest parent date);
 * else the clock. With `--target`, the later of that and the target commit's date.
 */
import type { ReferenceDate } from '../report/index.ts';
import { AspecError } from '../util/index.ts';
import { checkRevision, runGit, text, type GitContext } from './exec.ts';
import { resolveRef } from './refs.ts';
import { isWorkTree } from './worktree.ts';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** Whether the `YYYY-MM-DD` prefix names a real day (`Date.parse` rolls 02-30 over to March). */
function isCalendarDate(value: string): boolean {
  const day = value.slice(0, 10);
  const time = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === day;
}

/** `--as-of` as an ISO instant in UTC; a date alone means its start in UTC. Throws IN-006 (exit 2) otherwise. */
export function parseAsOf(value: string): string {
  const candidate = DATE_ONLY.test(value) ? `${value}T00:00:00Z` : value;
  const time = DATE_TIME.test(candidate) && isCalendarDate(candidate) ? Date.parse(candidate) : Number.NaN;
  if (Number.isNaN(time)) throw new AspecError('config', { rule: 'IN-006', template: 'invalid-date', actual: value });
  return new Date(time).toISOString();
}

/** Committer date of a commit as an ISO instant in UTC. */
export async function committerDate(ctx: GitContext, revision: string): Promise<string> {
  const commit = await resolveRef(ctx, revision);
  const output = await runGit(ctx, ['log', '-1', '--format=%cI', commit]);
  return new Date(text(output).trim()).toISOString();
}

export interface ReferenceDateInput {
  /** Repository to read dates from; `undefined` outside a repository */
  readonly git?: GitContext;
  readonly asOf?: string;
  readonly target?: string;
  readonly clock: () => Date;
}

async function headDate(ctx: GitContext, clock: () => Date): Promise<ReferenceDate> {
  const head = await runGit(ctx, ['log', '-1', '--format=%cI%x00%P', 'HEAD'], { okExitCodes: [128] });
  if (head.exitCode !== 0) return { date: clock().toISOString(), source: 'clock' };
  const [own = '', parents = ''] = text(head).trim().split('\0');
  const parentIds = parents.split(' ').filter((id) => id !== '');
  if (parentIds.length < 2) return { date: new Date(own).toISOString(), source: 'head' };
  const dates = await Promise.all(parentIds.map((id) => committerDate(ctx, id)));
  return { date: new Date(Math.max(...dates.map((date) => Date.parse(date)))).toISOString(), source: 'head-parents' };
}

async function inRepository(git: GitContext | undefined): Promise<GitContext | undefined> {
  return git !== undefined && (await isWorkTree(git)) ? git : undefined;
}

/** The reference date of a run and where it came from. */
export async function resolveReferenceDate(input: ReferenceDateInput): Promise<ReferenceDate> {
  if (input.asOf !== undefined) return { date: parseAsOf(input.asOf), source: 'option' };
  const git = await inRepository(input.git);
  if (git === undefined) {
    if (input.target !== undefined) throw new AspecError('config', { rule: 'IN-006', template: 'needs-repository' });
    return { date: input.clock().toISOString(), source: 'clock' };
  }
  const base = await headDate(git, input.clock);
  if (input.target === undefined) return base;
  const target = await committerDate(git, checkRevision(input.target));
  return target > base.date ? { date: target, source: 'target' } : base;
}
