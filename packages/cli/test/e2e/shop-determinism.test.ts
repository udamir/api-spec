/**
 * Determinism of S0 (AD §16.4, test/e2e/SCENARIO.md S3 last item, for the baseline): the baseline run twice in two
 * workspaces with different `TZ` and `LC_ALL` gives byte-identical trees, bundles, reports and commit ids.
 */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vite-plus/test';
import { runBaseline } from './support/baseline.ts';
import { DEFAULT_LOCALE, OTHER_LOCALE, type Locale } from './support/env.ts';
import { createWorkspace, snapshotFiles } from './support/workspace.ts';

interface Outcome {
  readonly files: ReadonlyMap<string, string>;
  readonly reports: ReadonlyMap<string, string>;
  readonly refs: ReadonlyMap<string, string>;
}

async function baselineIn(locale: Locale): Promise<Outcome> {
  const ws = await createWorkspace(locale);
  await runBaseline(ws);
  const text = (files: ReadonlyMap<string, Buffer>): Map<string, string> =>
    new Map([...files].map(([path, bytes]) => [path, ws.normalizer.apply(bytes.toString('utf8'))]));
  const reports = await snapshotFiles(ws.reportPath('.'));
  // the driver configuration `init`, `git install` and `git doctor` report is the clone's own wrapper
  // (`<clone>/.git/aspec/merge-driver.sh`); no other machine path reaches a report
  for (const path of reports.keys()) {
    const lines = (await readFile(ws.reportPath(path), 'utf8')).split('\n');
    const machine = lines.filter((line) => line.includes(ws.root) && !line.includes('/.git/aspec/merge-driver.sh'));
    expect(machine, path).toEqual([]);
  }
  return {
    files: text(await snapshotFiles(ws.work.dir)),
    reports: text(reports),
    refs: await ws.work.lsRemote(),
  };
}

describe('determinism of S0', () => {
  it('gives byte-identical trees, bundles, reports and commits under other TZ and LC_ALL', async () => {
    const first = await baselineIn(DEFAULT_LOCALE);
    const second = await baselineIn(OTHER_LOCALE);
    expect([...second.files.keys()]).toEqual([...first.files.keys()]);
    for (const [path, content] of first.files) expect(second.files.get(path), path).toBe(content);
    expect([...second.reports.keys()]).toEqual([...first.reports.keys()]);
    for (const [path, content] of first.reports) expect(second.reports.get(path), path).toBe(content);
    expect(first.files.has('dist/shop.yaml')).toBe(true);
    expect(first.reports.has('s0/init.md')).toBe(true);
    // fixed identity and commit dates: the commits themselves are equal, not only their trees
    expect([...second.refs]).toEqual([...first.refs]);
  });
});
