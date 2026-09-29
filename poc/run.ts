/**
 * POC runner: `pnpm poc E-05` or `pnpm poc all`.
 * Runs the experiment's vitest suite and writes poc/results/E-nn.json (DD Appendix B.7).
 */
import { spawnSync, execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { platform, arch } from 'node:os';
import { EXPERIMENTS } from './experiments.ts';
import { POC_ROOT, REPO_ROOT } from './lib.ts';

interface VitestAssertion { title: string; fullName: string; status: string; failureMessages: string[]; duration?: number }

function runOne(id: string): { verdict: string } {
  const exp = EXPERIMENTS.find((e) => e.id === id);
  if (!exp) throw new Error(`unknown experiment ${id}`);
  const dir = join(POC_ROOT, id);
  const measureFile = join(POC_ROOT, 'results', '.measure', `${id}.json`);
  const notesFile = join(POC_ROOT, 'results', '.measure', `${id}.notes.json`);
  rmSync(measureFile, { force: true });
  rmSync(notesFile, { force: true });
  mkdirSync(join(POC_ROOT, 'results'), { recursive: true });
  const out = join(POC_ROOT, 'results', `.vitest-${id}.json`);
  let criteria: { id: string; status: string; detail: string }[] = [];
  let verdict = 'not-implemented';
  if (existsSync(dir)) {
    spawnSync('npx', ['vitest', 'run', `poc/${id}/`, '--reporter=json', `--outputFile=${out}`], { cwd: REPO_ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
    if (existsSync(out)) {
      const rep = JSON.parse(readFileSync(out, 'utf8')) as { testResults: { assertionResults: VitestAssertion[] }[] };
      const asserts = rep.testResults.flatMap((t) => t.assertionResults);
      criteria = asserts.map((a) => {
        const m = /(TC-E\d\d-\d\d[a-z]?)/.exec(a.title);
        return { id: m ? m[1]! : a.title, status: a.status === 'passed' ? 'pass' : a.status === 'pending' || a.status === 'skipped' || a.status === 'todo' ? 'pending' : 'fail', detail: a.status === 'passed' || !a.failureMessages.length ? a.title : (a.failureMessages[0] ?? a.status).split('\n')[0]!.slice(0, 400) };
      });
      const fails = criteria.filter((c) => c.status === 'fail').length;
      const pend = criteria.filter((c) => c.status === 'pending').length;
      verdict = criteria.length === 0 ? 'not-implemented' : fails ? 'fail' : pend ? 'partial' : 'pass';
      rmSync(out, { force: true });
    }
  }
  let commit = '';
  try { commit = execSync('git rev-parse HEAD', { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a repo */ }
  const record = {
    experiment: id,
    title: exp.title,
    mechanics: exp.mechanics,
    gating: exp.gating,
    commit,
    platform: `${platform()}-${arch()}`,
    node: process.version,
    criteria,
    measurements: existsSync(measureFile) ? JSON.parse(readFileSync(measureFile, 'utf8')) : {},
    budgetDays: exp.budgetDays,
    findings: existsSync(notesFile) ? JSON.parse(readFileSync(notesFile, 'utf8')) : [],
    verdict,
  };
  writeFileSync(join(POC_ROOT, 'results', `${id}.json`), JSON.stringify(record, null, 2) + '\n');
  console.log(`${id} ${verdict} (${criteria.filter((c) => c.status === 'pass').length}/${criteria.length})`);
  return { verdict };
}

const arg = process.argv[2] ?? 'all';
const ids = arg === 'all' ? EXPERIMENTS.map((e) => e.id) : arg.split(',');
const summary: Record<string, string> = {};
for (const id of ids) summary[id] = runOne(id).verdict;
if (arg === 'all') writeFileSync(join(POC_ROOT, 'results', 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
