/**
 * Ticket resolution (EMD §13.1): `--ticket` wins, else the branch name through `change.branchPattern`; the ID must
 * match `change.ticketPattern`. A branch without a valid ticket cannot be prepared (CC-001).
 */
import { git } from '../vcs/git.ts';
import { changeConfig, type ChangeConfig } from './config.ts';

export interface TicketResult {
  ticket?: string;
  source: 'option' | 'branch' | 'none';
  /** why there is no ticket: no branch, nothing matched, or the candidate failed `ticketPattern` */
  problem?: 'no-branch' | 'no-match' | 'pattern';
  /** the rejected candidate (pattern problems) */
  candidate?: string;
  branch?: string;
}

export function resolveTicket(o: { branch?: string; ticket?: string }, cfg: Partial<ChangeConfig> = {}): TicketResult {
  const c = changeConfig(cfg);
  const valid = new RegExp(c.ticketPattern);
  const br = o.branch ? { branch: o.branch } : {};
  if (o.ticket !== undefined) {
    return valid.test(o.ticket) ? { ticket: o.ticket, source: 'option', ...br } : { source: 'none', problem: 'pattern', candidate: o.ticket, ...br };
  }
  if (!o.branch) return { source: 'none', problem: 'no-branch' };
  const m = new RegExp(c.branchPattern).exec(o.branch);
  const cand = m?.groups?.ticket ?? m?.[1];
  if (!cand) return { source: 'none', problem: 'no-match', ...br };
  return valid.test(cand) ? { ticket: cand, source: 'branch', ...br } : { source: 'none', problem: 'pattern', candidate: cand, ...br };
}

/** Current branch name (undefined on a detached HEAD). */
export async function currentBranch(cwd: string): Promise<string | undefined> {
  const r = await git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true });
  const b = r.stdout.trim();
  return r.code === 0 && b ? b : undefined;
}
