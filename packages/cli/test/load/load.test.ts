/**
 * The load profiles of SCENARIO.md: each profile's input is generated, imported with `aspec init` and run through the
 * implemented steps by the built CLI in a child process; wall time, peak RSS, output size and exit code go to
 * `test/load/results/<scale>/<profile>.json` and `summary.md`. Steps that wait for their command are `it.todo`.
 *
 * `LOAD_SCALE=smoke` (default) or `full`; `LOAD_PROFILE=<name>[,<name>]` runs only those profiles; `LOAD_ENFORCE=1` fails
 * a full run on budget breaches too; `LOAD_KEEP=1` keeps the working copies; `LOAD_RSS=probe` forces the RSS fallback.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { BUILT_CLI, PACKAGE } from '../support/builtCli.ts';
import { rssMethod } from './measure.ts';
import { DEFAULT_STEPS, PROFILE_NAMES, SCALES, type Profile, type Scale } from './profile.ts';
import { selectProfiles } from './profiles/index.ts';
import { writeProfileResult, writeSummary, type StepResult } from './results.ts';
import { runStep } from './steps.ts';
import { createWorkspace, type Workspace } from './workspace.ts';

function scaleOf(value: string | undefined): Scale {
  const scale = SCALES.find((known) => known === (value ?? 'smoke'));
  if (scale === undefined) throw new Error(`LOAD_SCALE: unknown scale ${value} (${SCALES.join(', ')})`);
  return scale;
}

const SCALE = scaleOf(process.env['LOAD_SCALE']);
const ENFORCE = SCALE === 'smoke' || process.env['LOAD_ENFORCE'] === '1';
const KEEP = process.env['LOAD_KEEP'] === '1';
const STEP_TIMEOUT_MS = SCALE === 'smoke' ? 600_000 : 3_000_000;

beforeAll(() => {
  if (process.env['LOAD_SKIP_BUILD'] !== '1')
    execFileSync('pnpm', ['exec', 'vp', 'pack'], { cwd: PACKAGE, stdio: 'ignore' });
}, 300_000);

afterAll(async () => {
  await writeSummary(SCALE, PROFILE_NAMES);
});

function profileSuite(profile: Profile): void {
  describe(`${profile.name} (${SCALE})`, () => {
    let workspace: Workspace | undefined;
    const rows: StepResult[] = [];

    beforeAll(async () => {
      workspace = await createWorkspace(profile, SCALE);
    }, 600_000);

    afterAll(async () => {
      if (workspace === undefined) return;
      const tree = workspace.tree;
      await writeProfileResult({
        profile: profile.name,
        scale: SCALE,
        stresses: profile.stresses,
        environment: { node: process.version, platform: process.platform, arch: process.arch, rss: rssMethod() },
        shape: workspace.generated.shape,
        measured: {
          inputBytes: workspace.inputBytes,
          ...(tree === undefined
            ? {}
            : {
                treeFiles: tree.files,
                treeBytes: tree.bytes,
                largestFile: tree.largest.path,
                largestFileLines: tree.largest.lines,
                largestFileBytes: tree.largest.bytes,
              }),
        },
        steps: rows,
        pending: profile.pending,
      });
      if (!KEEP) await workspace.remove();
    }, 600_000);

    for (const step of profile.steps ?? DEFAULT_STEPS)
      it(
        step,
        async () => {
          if (workspace === undefined) throw new Error('no workspace');
          const row = await runStep({ workspace, step, script: BUILT_CLI, timeoutMs: STEP_TIMEOUT_MS });
          rows.push(row);
          expect(row.status === 'error' ? row.note : row.exitCode, row.note).toBe(row.expectedExit);
          if (ENFORCE) expect(row.status, `${step}: ${row.wallMs} ms, ${row.peakRssMb} MB`).toBe('ok');
        },
        STEP_TIMEOUT_MS + 60_000,
      );

    for (const pending of profile.pending) it.todo(`${profile.name}: ${pending}`);
  });
}

for (const profile of selectProfiles(process.env['LOAD_PROFILE'])) profileSuite(profile);
