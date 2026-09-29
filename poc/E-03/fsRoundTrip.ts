/**
 * File-system and git round trip of encoded names (TC-E03-06). Plain Node (no test framework), so the E-30 script
 * can run it inside a Linux container too.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { foldKey } from '../../src/layout/encode.ts';
import { codePointCompare } from '../../src/util/canon.ts';

export interface FsRoundTrip {
  caseSensitive: boolean;
  names: number;
  /** groups of names that ended up in one file */
  collisions: string[][];
  /** groups predicted by foldKey for a case-insensitive file system */
  predicted: string[][];
  /** files after git add/commit/clone equal the files written (for the names that did not collide) */
  gitExact: boolean;
  gitMismatch: string[];
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'poc', GIT_AUTHOR_EMAIL: 'poc@example.com', GIT_COMMITTER_NAME: 'poc', GIT_COMMITTER_EMAIL: 'poc@example.com', GIT_CONFIG_NOSYSTEM: '1', HOME: cwd } });
}

export function fsRoundTrip(encoded: string[]): FsRoundTrip {
  const root = mkdtempSync(join(tmpdir(), 'apicli-e03-'));
  try {
    const dir = join(root, 'repo', 'names');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, 'CaseProbe'), 'x');
    const caseSensitive = !existsSync(join(root, 'caseprobe'));
    const unique = [...new Set(encoded)].sort(codePointCompare);
    for (const n of unique) writeFileSync(join(dir, `${n}.yaml`), n);
    // a name whose file now holds another name's content collided with it
    const byContent = new Map<string, string[]>();
    for (const n of unique) {
      const content = readFileSync(join(dir, `${n}.yaml`), 'utf8');
      byContent.set(content, [...(byContent.get(content) ?? []), n]);
    }
    const collisions = [...byContent.values()].filter((g) => g.length > 1).map((g) => g.sort(codePointCompare)).sort((a, b) => codePointCompare(a[0]!, b[0]!));
    const fold = new Map<string, string[]>();
    for (const n of unique) fold.set(foldKey(n), [...(fold.get(foldKey(n)) ?? []), n]);
    const predicted = [...fold.values()].filter((g) => g.length > 1).map((g) => g.sort(codePointCompare)).sort((a, b) => codePointCompare(a[0]!, b[0]!));
    // git round trip
    const repo = join(root, 'repo');
    git(repo, ['init', '-q']);
    git(repo, ['config', 'core.autocrlf', 'false']);
    git(repo, ['config', 'core.precomposeunicode', 'true']);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'names']);
    const clone = join(root, 'clone');
    git(root, ['clone', '-q', repo, clone]);
    const written = readdirSync(dir).sort(codePointCompare);
    const cloned = readdirSync(join(clone, 'names')).sort(codePointCompare);
    const gitMismatch = written.filter((f, i) => cloned[i] !== f || readFileSync(join(dir, f), 'utf8') !== readFileSync(join(clone, 'names', f), 'utf8'));
    return { caseSensitive, names: unique.length, collisions, predicted, gitExact: gitMismatch.length === 0 && written.length === cloned.length, gitMismatch };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
