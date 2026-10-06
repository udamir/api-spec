/**
 * A migrations repository in a git sandbox (test/harness/gitSandbox.ts): main with a baseline, merges of MR branches
 * that add one pending migration each, the apply job with bot commits (Migrations design §6.1).
 */
import { GitSandbox } from '../../test/harness/gitSandbox.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { DirWorkspace, initMigrations, applyPending, serializeMigration, PENDING_DIR, type ApplyOptions } from '../../src/migrate/index.ts';
import type { Migration } from '../../src/migrate/types.ts';

export class MigRepo {
  readonly ws: DirWorkspace;
  bots = 0;
  private constructor(readonly sb: GitSandbox) { this.ws = new DirWorkspace(sb.dir); }

  static async create(files: Record<string, string> = entityTreeFiles()): Promise<MigRepo> {
    const sb = GitSandbox.create({ ...files, '.gitignore': '.aspec/\n' });
    const r = new MigRepo(sb);
    await initMigrations(r.ws, { commit: sb.head(), embed: false });
    sb.commit({ message: 'aspec: baseline' });
    return r;
  }

  get dir(): string { return this.sb.dir; }
  head(ref = 'HEAD'): string { return this.sb.head(ref); }
  checkout(ref: string): void { this.sb.checkout(ref); }

  /** A branch from `from` with one commit that adds the pending migration. */
  branch(name: string, m: Migration, from = 'main'): string {
    this.sb.git(['checkout', '-q', '-b', name, from]);
    const path = `${PENDING_DIR}/${m.migration}.yaml`;
    this.sb.commit({ message: `${m.ticket}: ${m.title}`, files: { [path]: serializeMigration(m) } });
    this.sb.checkout('main');
    return path;
  }

  /** Commit the working tree on the current branch. */
  commit(message: string): string { return this.sb.commit({ message }); }

  /** Merge an MR branch into main (`--no-ff`, a merge commit like GitLab's merge method). */
  merge(name: string): { code: number; sha: string } {
    this.sb.checkout('main');
    const r = this.sb.git(['merge', '--no-ff', '--no-edit', name], { allowFail: true });
    return { code: r.code, sha: this.head() };
  }

  /** The apply job: apply pending migrations and push one bot commit per migration. */
  async apply(opts: ApplyOptions = {}): Promise<Awaited<ReturnType<typeof applyPending>>> {
    this.sb.checkout('main');
    return applyPending(this.ws, {
      check: false, ...opts,
      onApplied: (seq, m) => { this.sb.commit({ message: `aspec: apply ${seq} ${m.ticket}\n\nAspec-Ticket: ${m.ticket}\nAspec-Migration: ${m.migration}` }); this.bots++; },
    });
  }

  /** `git rebase main` of a branch; returns the exit code. */
  rebase(name: string, onto = 'main'): number {
    this.sb.checkout(name);
    const r = this.sb.git(['rebase', onto], { allowFail: true });
    if (r.code !== 0) this.sb.git(['rebase', '--abort'], { allowFail: true });
    return r.code;
  }

  cleanup(): void { this.sb.cleanup(); }
}
