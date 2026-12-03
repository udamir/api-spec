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
      apply: '2c908d37332964367519b4a39619db9abe50c061fe33f4c79c65998fcb8c2614',
      check: 'a52dd235c3d2517aee141b05a2f4e90e0918c67f573c1a5ac31e9abcbb91a829',
      'fix-plan': 'ea4ee268d2132114870859c469c6068ac5e1583912d3b044a004be2e147073dd',
      bundle: 'd5b7f86d6f7743373ffc66da7a33225b8000100ba1db3167de114c50d1a14755',
      diff: 'a622ce8a00fa05ac84906701fb5a105f240ba8c177b779b4acf322f6e110874b',
      changelog: 'ee283227fb72077a2af3b4dc870788ed6f5228d33ec0af91f7152128e4d8bfc8',
      capture: '1b706df2bfeadca967757e63df0d5278b4990bc438774c4007ee6459f98db897',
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
      capture: '7e24fd23db6267a8b0a863d55ac70f608c5bcb8c47bdc605cb826729d54581bc',
    });
  });

  it('many-operations: check of 200 endpoints with path templates', async () => {
    const ws = await workspace('many-operations');
    const digests: Digests = {};
    await step(ws, digests, 'check', ['check', '--report', 'json']);
    expect(digests).toEqual({ check: '55818868a5cbb8b13c5f726524d173903e4524c0669ac342d0a3c7584a6f80fd' });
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
      'verify-history': 'e565043d2501f523598de0a43aaf4cd4851f1208ffa2d9f25b5ad51b1d869273',
      rebase: '23f595a42e6f36b75743fd13c4e4494074c0ababe38c8e32125db392e68c05c5',
    });
  });
});
