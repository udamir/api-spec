/**
 * Byte-identical outputs of the commands the performance work changed, on generated trees (the load profiles at smoke
 * scale, built by the same generators): every report and every written file is digested and compared with the digest
 * the code produced before the optimizations (commit 69fad9d). A digest that changes means an optimization changed an
 * output: find the step in `steps` and compare its outputs with the previous code before updating the golden value.
 * `many-operations` and `long-history` were re-recorded when shared-mode `init` started to extract repeated inline
 * shapes as view files (`src/init/plan/views.ts`): the init tree, and with it every later output, gained those views.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { runCli } from '../support/runCli.ts';
import { INIT_LAYOUT } from '../load/openapi.ts';
import { selectProfiles } from '../load/profiles/index.ts';
import {
  INPUT_FILE,
  afterInit,
  createWorkspace,
  prepareCapture,
  prepareRebase,
  type Workspace,
} from '../load/workspace.ts';
import { ASPEC_VERSION } from '../../src/report/index.ts';
import { sha256 } from '../../src/util/index.ts';

/** Digests of the reports and written files of each step, by step. */
type Digests = Record<string, string>;

async function filesUnder(dir: string, folder = ''): Promise<string[]> {
  const entries = await readdir(join(dir, folder), { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.name === '.git') return [];
      return entry.isDirectory() ? filesUnder(dir, path) : [path];
    }),
  );
  return nested.flat().sort();
}

/** Folders of `.aspec/` that hold no output: the transaction folder, the check cache and the expected-tree cache (keyed by the aspec version). */
const NOT_OUTPUT = ['.aspec/txn/', '.aspec/cache/', '.aspec/expected/'];

/**
 * The version the digests below were recorded with. Reports stamp the running version, so the text is digested with the
 * running version replaced by this one: a release bump keeps the digests, any other output change does not.
 */
const RECORDED_VERSION = '1.0.0-rc.0';

function recorded(text: string): string {
  return text.replaceAll(`"${ASPEC_VERSION}"`, `"${RECORDED_VERSION}"`);
}

/** The digest of every file of the working copy (but `.git`, the transaction folder and the cache) and of `extra`. */
async function treeDigest(dir: string, extra = ''): Promise<string> {
  const parts: string[] = [recorded(extra)];
  for (const path of await filesUnder(dir))
    if (!NOT_OUTPUT.some((folder) => path.startsWith(folder)))
      parts.push(path, sha256(recorded(await readFile(join(dir, path), 'utf8'))));
  return sha256(parts.join('\n'));
}

async function step(ws: Workspace, digests: Digests, name: string, argv: readonly string[]): Promise<void> {
  const run = await runCli(argv, ws.dir);
  digests[name] = await treeDigest(ws.dir, `${run.exitCode}\n${run.stdout}`);
}

async function workspace(profile: string): Promise<Workspace> {
  const [selected] = selectProfiles(profile);
  if (selected === undefined) throw new Error(profile);
  const ws = await createWorkspace(selected, 'smoke');
  const init = await runCli(['init', INPUT_FILE, '--name', selected.name, ...INIT_LAYOUT], ws.dir);
  expect(init.exitCode).toBe(0);
  await afterInit(ws);
  return ws;
}

describe('byte-identical outputs on generated trees', () => {
  it('wide-cascade: apply, check, fix, bundle, diff, changelog, capture', async () => {
    const ws = await workspace('wide-cascade');
    const digests: Digests = {};
    await step(ws, digests, 'apply', ['migration', 'apply', '--report', 'json']);
    await step(ws, digests, 'check', ['check', '--report', 'json']);
    await step(ws, digests, 'fix-plan', ['fix', '--plan', '--report', 'json']);
    await step(ws, digests, 'bundle', ['bundle', '--out-dir', 'dist', '--sourcemap', '--verify', '--report', 'json']);
    await step(ws, digests, 'diff', ['diff', '--base', 'main', '--report', 'json']);
    await step(ws, digests, 'changelog', ['changelog', '--migration', 'WIDE-1', '--report', 'json']);
    const view = join(ws.dir, 'schemas/Base0View0.yaml');
    await writeFile(view, (await readFile(view, 'utf8')).replace('description: View 0', 'description: Edited view 0'));
    await step(ws, digests, 'capture', ['migration', 'capture', '--report', 'json']);
    expect(digests).toEqual({
      apply: '4b32bf071f319a1e7faee8b8dc92d7339fdca7d311ec1c6f83b365ea7324f467',
      check: '2e3e3009489d7e477c59318bca4ecd54169c5c52d8cf67b220d8c87e4eab1f2c',
      'fix-plan': 'bc07dc3ebaaa92e3df5331c0b526f9476c8c7fc2b5c2f960f7589d0a4baed982',
      bundle: '007a830af42d55b04f4588a3f5ca41eee4d2db0eb0f7616a0e82538360cc725b',
      diff: '7c479432dbc65f03b4f5843dc3905bf3980593214ceb3124dffd254cee878371',
      changelog: '90b027ee18cb59493d8c9caa4486f55ca760bd4289cd5b47886acd20432085b1',
      capture: 'fe1f045c9a8f8ffec62501d41a59a2b5833d105696f7052e8fea5f35eb95c308',
    });
  });

  it('many-files: check, bundle, capture of a new migration', async () => {
    const ws = await workspace('many-files');
    const digests: Digests = {};
    await step(ws, digests, 'check', ['check', '--report', 'json']);
    await step(ws, digests, 'bundle', ['bundle', '--out-dir', 'dist', '--sourcemap', '--report', 'json']);
    await prepareCapture(ws);
    await step(ws, digests, 'capture', ['migration', 'capture', '--report', 'json']);
    expect(digests).toEqual({
      check: '83083948d0671f71912a20387ddcfaf0d1917e45e071c63a3cf06d217d02be91',
      bundle: '783b4d9be4737bd79fce740a944b8c9a9d871c83d69248a306892e91c21d3910',
      capture: 'bf354606e16a5897598edaa7442b0b77596fa1c6dfcb611973139c1662cce8b9',
    });
  });

  it('many-operations: check of 200 endpoints with path templates', async () => {
    const ws = await workspace('many-operations');
    const digests: Digests = {};
    await step(ws, digests, 'check', ['check', '--report', 'json']);
    expect(digests).toEqual({ check: '9166562ce740992eb6e882e98362ce7fb93d0c932e1eeb80a7172f73a6b32838' });
  });

  it('long-history: changelog, verify-history, rebase', async () => {
    const ws = await workspace('long-history');
    const digests: Digests = {};
    await step(ws, digests, 'changelog', ['changelog', '--report', 'json']);
    await step(ws, digests, 'changelog-md', ['changelog', '--by', 'endpoint', '--report', 'md']);
    await step(ws, digests, 'verify-history', ['check', '--verify-history', '--report', 'json']);
    await prepareRebase(ws);
    await step(ws, digests, 'rebase', ['rebase', '--target', 'main', '--report', 'json']);
    expect(digests).toEqual({
      changelog: '64a4874b9b59c1492ef8cb498bba06e920aec3931c285857e4ab8349a1fc9b4b',
      'changelog-md': 'a7ca94ca34e6debea84d9ccfa30bbf59fbac185200d4e8f58c94bcb4cbde4971',
      'verify-history': '9da492a5727465a8fdd4fc6a85875558d1272a5b5f22b94449707a46ff0f63fa',
      rebase: '4bde8195ff12fdae55dec9b2644fffa97db88edcbddd1fe0fc84fe1fcf7e392c',
    });
  });
});
