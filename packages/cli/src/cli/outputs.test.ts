/**
 * Byte-identical outputs of the commands the performance work changed, on generated trees (the load profiles at smoke
 * scale, built by the same generators): every report and every written file is digested and compared with the digest
 * the code produced before the optimizations (commit 69fad9d). A digest that changes means an optimization changed an
 * output: find the step in `steps` and compare its outputs with the previous code before updating the golden value.
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { runCli } from '../../test/support/runCli.ts';
import { INIT_LAYOUT } from '../../test/load/openapi.ts';
import { selectProfiles } from '../../test/load/profiles/index.ts';
import {
  INPUT_FILE,
  afterInit,
  createWorkspace,
  prepareCapture,
  prepareRebase,
  type Workspace,
} from '../../test/load/workspace.ts';
import { sha256 } from '../util/index.ts';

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

/** Folders of `.aspec/` that hold no output: the transaction folder and the check cache. */
const NOT_OUTPUT = ['.aspec/txn/', '.aspec/cache/'];

/** The digest of every file of the working copy (but `.git`, the transaction folder and the cache) and of `extra`. */
async function treeDigest(dir: string, extra = ''): Promise<string> {
  const parts: string[] = [extra];
  for (const path of await filesUnder(dir))
    if (!NOT_OUTPUT.some((folder) => path.startsWith(folder)))
      parts.push(path, sha256(await readFile(join(dir, path))));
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
      check: 'bfe85570b25fc3b1fb1457c6f0720f5c26739b0c836cbabd24405b7f3d31a6dc',
      'fix-plan': '003ab676e239b6f21671ddcd0ffa475922dcb526dfcad9460176dc38160a8024',
      bundle: '4a5fcb98bf788989fcf55dc3e88f7865a4094c1b5a0e357b4aa76b9d0975d6bb',
      diff: 'a622ce8a00fa05ac84906701fb5a105f240ba8c177b779b4acf322f6e110874b',
      changelog: 'ee283227fb72077a2af3b4dc870788ed6f5228d33ec0af91f7152128e4d8bfc8',
      capture: '4180084613be7e990777127af75dda21fa5b073b8cc3016976978bccf9172a2f',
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
      check: '30cca62a195f8c8c0d9c177fa72cedd10b74a6673c4a9670cf4a4fba2c142d2a',
      bundle: '47d00d897f8d2c799b1ee857b33155451ebe77bcafeb27e5a81b89a7570f7027',
      capture: 'bf354606e16a5897598edaa7442b0b77596fa1c6dfcb611973139c1662cce8b9',
    });
  });

  it('many-operations: check of 200 endpoints with path templates', async () => {
    const ws = await workspace('many-operations');
    const digests: Digests = {};
    await step(ws, digests, 'check', ['check', '--report', 'json']);
    expect(digests).toEqual({ check: '5b8bdc94a3ed0da20c18cae5076b11980a144dc72a283db4c386a1644a241c07' });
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
      changelog: '23ee05e339b038cbc93875a0ae441ef2df394cb64be40f7c287f1f42082309f2',
      'changelog-md': 'a96a2dc5ccf7cd3af92945d6375de4c8253599246ab2933eb0f43cfbc5b09f88',
      'verify-history': 'ee21813962de2d2daba49b4fa096d3f2f36caad7944778550ee7a1374d0fe647',
      rebase: '23f595a42e6f36b75743fd13c4e4494074c0ababe38c8e32125db392e68c05c5',
    });
  });
});
