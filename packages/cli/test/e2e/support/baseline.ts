/**
 * S0 of the scenario (test/e2e/SCENARIO.md): the shop contract imported on `master`, checked, bundled, committed,
 * pushed and tagged `v1.0.0`. Every step checks its exit code as it runs (with the command output on failure) and
 * records what the tests assert on afterwards; the determinism test runs it twice.
 */
import { join } from 'node:path';
import { expect } from 'vite-plus/test';
import { describeRun } from './process.ts';
import { addShopContract, snapshotFiles, SHOP_INPUT, type AspecRun, type Workspace } from './workspace.ts';

/** S0 step 2: `aspec init` with the options of the scenario. */
export const INIT_ARGS: readonly string[] = [
  'init',
  SHOP_INPUT,
  '--mode',
  'shared',
  '--api-folder',
  '/api',
  '--strip-api-path-prefix',
  '/api/{version}/',
  '--codeowners',
  '@team/api',
];

export interface Baseline {
  /** The commit that added the contract (before `init`) */
  readonly contract: string;
  readonly init: AspecRun;
  /** The clone right after `init`: every file outside `.git` */
  readonly initTree: ReadonlyMap<string, Buffer>;
  readonly install: AspecRun;
  readonly doctor: AspecRun;
  readonly check: AspecRun;
  readonly bundle: AspecRun;
  readonly bundleAgain: AspecRun;
  /** `dist/` after the first and the second bundle */
  readonly dist: readonly [ReadonlyMap<string, Buffer>, ReadonlyMap<string, Buffer>];
  /** The `init` commit on master, tagged `v1.0.0` */
  readonly initCommit: string;
}

function expectExit(run: AspecRun, code: number): AspecRun {
  expect(run.exitCode, describeRun(run)).toBe(code);
  return run;
}

/**
 * S0 step 1: the clone of the empty origin gets the contract the team imports (committed and pushed, so the reference
 * date of every later command is a commit date, never the clock).
 */
async function addContract(ws: Workspace): Promise<string> {
  await addShopContract(ws.work);
  const contract = await ws.work.commitAll('Add the shop contract (OpenAPI 3.0.3)');
  await ws.work.push(['--set-upstream', 'origin', 'master']);
  ws.normalizer.sha('contract', contract);
  return contract;
}

async function bundleTwice(ws: Workspace): Promise<Pick<Baseline, 'bundle' | 'bundleAgain' | 'dist'>> {
  const args = ['bundle', '--out-dir', 'dist', '--verify'];
  const bundle = expectExit(await ws.aspec(args, { reports: { json: 's0/bundle.json' } }), 0);
  const first = await snapshotFiles(join(ws.work.dir, 'dist'));
  const bundleAgain = expectExit(await ws.aspec(args, { reports: { json: 's0/bundle-again.json' } }), 0);
  const second = await snapshotFiles(join(ws.work.dir, 'dist'));
  return { bundle, bundleAgain, dist: [first, second] };
}

/** Runs S0 steps 1–6 in `ws`. */
export async function runBaseline(ws: Workspace): Promise<Baseline> {
  const contract = await addContract(ws);
  const init = expectExit(await ws.aspec(INIT_ARGS, { reports: { json: 's0/init.json', md: 's0/init.md' } }), 0);
  const initTree = await snapshotFiles(ws.work.dir);
  const install = expectExit(await ws.aspec(['git', 'install'], { reports: { json: 's0/git-install.json' } }), 0);
  const doctor = expectExit(await ws.aspec(['git', 'doctor'], { reports: { json: 's0/git-doctor.json' } }), 0);
  const check = expectExit(await ws.aspec(['check'], { reports: { json: 's0/check.json' } }), 0);
  const bundled = await bundleTwice(ws);
  const initCommit = await ws.work.commitAll('init');
  await ws.work.push(['origin', 'master']);
  await ws.work.tag('v1.0.0', 'Shop API 1.0.0: the imported baseline');
  await ws.work.push(['origin', 'v1.0.0']);
  ws.normalizer.sha('base', initCommit);
  return { contract, init, initTree, install, doctor, check, ...bundled, initCommit };
}
