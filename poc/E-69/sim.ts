/**
 * Merge simulation for migrations (E-69, E-72): open MRs (one pending migration each) on a git sandbox, merged in
 * order under strict alignment (serial merges, auto-realign job after every apply) or overlap alignment (merge trains
 * of non-overlapping MRs). Counts text conflicts, realignments, conflicts asked of a person and approval resets.
 */
import { MigRepo } from '../E-68/repo.ts';
import { mig } from '../E-63/fixture.ts';
import { applyJob, autoRealign, gitRun } from '../../src/migrate/ci.ts';
import { DirWorkspace, buildPreview, compile, lastSeq, loadState, readPending, rebaseMigration, resolveConflict, listConflicts } from '../../src/migrate/index.ts';
import { entriesAfter } from '../../src/migrate/history.ts';
import { touchedFiles } from '../../src/migrate/rules.ts';

type C = [string, string, Record<string, unknown>];

export interface MR {
  name: string;
  ticket: string;
  changes: C[];
  approved?: string;
  realigns: number;
  autoRealigns: number;
  personConflicts: number;
  resets: number;
  textConflicts: number;
  landedAt?: number;
  trainsDropped: number;
}

export interface SimStats {
  mode: 'strict' | 'overlap';
  mrs: number;
  landed: number;
  textConflicts: number;
  realigns: number;
  autoRealigns: number;
  personConflicts: number;
  approvalResets: number;
  approvalsKept: number;
  ticks: number;
  applyRuns: number;
  botCommits: number;
  ms: number;
  perMr: Record<string, { realigns: number; person: number; resets: number; landedAt?: number }>;
}

export class Sim {
  mrs: MR[] = [];
  tick = 0;
  applyRuns = 0;
  bots = 0;
  kept = 0;
  private constructor(readonly repo: MigRepo) {}

  static async create(): Promise<Sim> { return new Sim(await MigRepo.create()); }

  get dir(): string { return this.repo.dir; }

  /** Open an MR: a branch from main's head with one pending migration on main's last applied migration. */
  async open(ticket: string, title: string, changes: C[]): Promise<MR> {
    const m = mig(ticket, title, changes, lastSeq(new DirWorkspace(this.dir)));
    const name = `feature/${ticket}`;
    this.repo.branch(name, m, 'main');
    const mr: MR = { name, ticket, changes, realigns: 0, autoRealigns: 0, personConflicts: 0, resets: 0, textConflicts: 0, trainsDropped: 0 };
    mr.approved = await this.digest(mr);
    this.mrs.push(mr);
    return mr;
  }

  /** Change report digest of an MR (what reviewers approve). */
  async digest(mr: MR): Promise<string> {
    gitRun(this.dir, ['checkout', '-q', mr.name]);
    try { return (await buildPreview(new DirWorkspace(this.dir), { bundles: false })).reportDigest; } finally { gitRun(this.dir, ['checkout', '-q', 'main']); }
  }

  aligned(mr: MR): boolean {
    gitRun(this.dir, ['checkout', '-q', mr.name]);
    try {
      const ws = new DirWorkspace(this.dir);
      const p = readPending(ws);
      const head = gitRun(this.dir, ['show', 'main:migrations/changelog.yaml']).stdout.match(/seq: "?(\d{6})"?/g)?.at(-1)?.replace(/\D/g, '') ?? '';
      return !!p && p.migration.base === head;
    } finally { gitRun(this.dir, ['checkout', '-q', 'main']); }
  }

  /** A person realigns an MR: git rebase, migrate rebase, every conflict resolved by keeping the branch's change. */
  async personRealign(mr: MR): Promise<void> {
    gitRun(this.dir, ['checkout', '-q', mr.name]);
    const rb = gitRun(this.dir, ['rebase', 'main'], { allowFail: true });
    if (rb.code !== 0) { mr.textConflicts++; gitRun(this.dir, ['rebase', '--abort'], { allowFail: true }); }
    const ws = new DirWorkspace(this.dir);
    const r = await rebaseMigration(ws, {});
    for (const k of listConflicts(r.migration)) await resolveConflict(ws, k.id, k.kind === 'K3' ? { retarget: true } : k.kind === 'K5' ? { take: 'main' } : { take: 'branch' });
    mr.personConflicts += r.conflicts.length;
    if (gitRun(this.dir, ['status', '--porcelain', '--', 'migrations/pending']).stdout.trim()) { gitRun(this.dir, ['add', '--', 'migrations/pending']); gitRun(this.dir, ['commit', '-q', '-m', `realign ${mr.name} (person)`]); }
    gitRun(this.dir, ['checkout', '-q', 'main']);
    mr.realigns++;
    const d = await this.digest(mr);
    if (d !== mr.approved) { mr.resets++; mr.approved = d; } else this.kept++;
  }

  async merge(mr: MR): Promise<void> {
    const r = this.repo.merge(mr.name);
    if (r.code !== 0) { mr.textConflicts++; gitRun(this.dir, ['merge', '--abort'], { allowFail: true }); throw new Error(`text conflict merging ${mr.name}`); }
  }

  async apply(): Promise<void> {
    this.applyRuns++;
    const r = await applyJob(this.dir, { owner: `apply-${this.applyRuns}` });
    if (r.report?.stopped) throw new Error(`apply stopped: ${JSON.stringify(r.report.stopped.findings.map((f) => [f.rule, f.actual]))}`);
    this.bots += r.commits.length;
  }

  /** The auto-realign job after an apply: every open MR realigned when its replay has no conflict. */
  async autoRealignAll(open: MR[]): Promise<void> {
    for (const mr of open) {
      const r = await autoRealign(this.dir, mr.name, mr.approved);
      if (r.textConflict) { mr.textConflicts++; continue; }
      if (!r.pushed) continue;
      mr.realigns++; mr.autoRealigns++;
      if (r.approvalKept) this.kept++; else { mr.resets++; mr.approved = r.reportDigest; }
    }
  }

  /** Strict alignment: one MR at a time, auto-realign after every apply, a person for conflicted realignments. */
  async runStrict(): Promise<void> {
    const queue = [...this.mrs];
    while (queue.length) {
      const mr = queue.shift()!;
      if (!this.aligned(mr)) await this.personRealign(mr);
      await this.merge(mr);
      await this.apply();
      mr.landedAt = ++this.tick;
      await this.autoRealignAll(queue);
    }
  }

  /** Files a migration touches on main's current tree (for the overlap check of a merge train). */
  async touched(mr: MR): Promise<Set<string>> {
    gitRun(this.dir, ['checkout', '-q', mr.name]);
    try {
      const ws = new DirWorkspace(this.dir);
      const r = await compile(await loadState(ws), readPending(ws)!.migration.changes, { stopOnError: false });
      return new Set(r.changes.flatMap((c) => c.prims.map((p) => p.file)));
    } finally { gitRun(this.dir, ['checkout', '-q', 'main']); }
  }

  /**
   * Overlap alignment with merge trains: a train of up to `size` MRs; an MR whose files overlap an earlier member of
   * the train (or a migration applied since its base) leaves the train and is realigned; the others merge on a newer
   * base than reviewed (T2) and are applied in one apply run.
   */
  async runOverlap(size = 5): Promise<void> {
    let queue = [...this.mrs];
    while (queue.length) {
      const train = queue.slice(0, size);
      const taken = new Set<string>();
      const passed: MR[] = [];
      const dropped: MR[] = [];
      for (const mr of train) {
        const files = await this.touched(mr);
        const overlap = [...files].some((f) => taken.has(f)) || await this.overlapsMain(mr, files);
        if (overlap) { dropped.push(mr); mr.trainsDropped++; continue; }
        for (const f of files) taken.add(f);
        passed.push(mr);
      }
      if (!passed.length) {
        // the first MR is realigned by a person and lands alone
        const mr = dropped.shift()!;
        await this.personRealign(mr);
        passed.push(mr);
      }
      for (const mr of passed) await this.merge(mr);
      await this.apply();
      this.tick++;
      for (const mr of passed) mr.landedAt = this.tick;
      queue = queue.filter((m) => !passed.includes(m));
      // dropped MRs: the realign job tries automatically; conflicts wait for a person in the next train
      await this.autoRealignAll(dropped);
    }
  }

  /** Overlap alignment (§7.1): a migration applied on main since the MR's base touched a file the MR touches, or the MR no longer applies. */
  async overlapsMain(mr: MR, files: Set<string>): Promise<boolean> {
    gitRun(this.dir, ['checkout', '-q', mr.name]);
    let base = '';
    let changes;
    try { const p = readPending(new DirWorkspace(this.dir))!; base = p.migration.base; changes = p.migration.changes; } finally { gitRun(this.dir, ['checkout', '-q', 'main']); }
    const ws = new DirWorkspace(this.dir);
    const since = touchedFiles(entriesAfter(ws, base));
    if ([...files].some((f) => since.has(f))) return true;
    const r = await compile(await loadState(ws), changes);
    return r.failures.length > 0;
  }

  stats(mode: 'strict' | 'overlap', ms: number): SimStats {
    const sum = (f: (m: MR) => number) => this.mrs.reduce((n, m) => n + f(m), 0);
    return {
      mode, mrs: this.mrs.length, landed: this.mrs.filter((m) => m.landedAt).length, textConflicts: sum((m) => m.textConflicts), realigns: sum((m) => m.realigns), autoRealigns: sum((m) => m.autoRealigns),
      personConflicts: sum((m) => m.personConflicts), approvalResets: sum((m) => m.resets), approvalsKept: this.kept, ticks: this.tick, applyRuns: this.applyRuns, botCommits: this.bots, ms: Math.round(ms),
      perMr: Object.fromEntries(this.mrs.map((m) => [m.ticket, { realigns: m.realigns, person: m.personConflicts, resets: m.resets, ...(m.landedAt ? { landedAt: m.landedAt } : {}) }])),
    };
  }

  cleanup(): void { this.repo.cleanup(); }
}
