import { lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';
import { OLD_TREE, readTree, writeTree } from '../support/txnFixture.ts';
import { createFinding, CORE_REGISTRY } from '../../src/report/index.ts';
import { MemoryStore } from '../../src/store/index.ts';
import { configureCrashpoints, sha256 } from '../../src/util/index.ts';
import {
  GATE_MODES,
  OverlayStore,
  TXN_FOLDER,
  commitJournaled,
  runTransaction,
  type GateHook,
} from '../../src/txn/index.ts';

afterEach(() => {
  configureCrashpoints(undefined);
});

async function root(): Promise<string> {
  const dir = await tempDir();
  await writeTree(dir.path, OLD_TREE);
  return dir.path;
}

const stage = async (overlay: OverlayStore): Promise<void> => {
  await overlay.write('openapi.yaml', 'openapi: 3.1.0\ninfo: {}\n');
  await overlay.write('schemas/A.yaml', 'a: 1\n');
  await overlay.remove('types/T.yaml');
  await overlay.remove('types/missing.yaml');
  await overlay.write('api/x.yaml', new TextEncoder().encode('x: 1\n'));
};

function writeOne(path: string): (overlay: OverlayStore) => Promise<void> {
  return async (overlay) => overlay.write(path, 'x');
}

describe('OverlayStore', () => {
  it('stages writes and deletes over a base store', async () => {
    const base = new MemoryStore({ 'a.yaml': 'a', 'b/c.yaml': 'c', 'b/d.yaml': 'd' });
    const overlay = new OverlayStore(base);
    await overlay.write('b/e.yaml', 'e');
    await overlay.remove('b/c.yaml');
    await overlay.write('a.yaml', 'a');
    expect(await overlay.list()).toEqual(['a.yaml', 'b/d.yaml', 'b/e.yaml']);
    expect(await overlay.list('b')).toEqual(['b/d.yaml', 'b/e.yaml']);
    expect(await overlay.list('x')).toEqual([]);
    expect(await overlay.read('b/c.yaml')).toBeUndefined();
    expect(new TextDecoder().decode(await overlay.read('b/e.yaml'))).toBe('e');
    expect(new TextDecoder().decode(await overlay.read('b/d.yaml'))).toBe('d');
    expect(await base.read('b/e.yaml')).toBeUndefined();
    expect(await overlay.plan()).toEqual([
      { path: 'b/c.yaml', action: 'delete', before: sha256('c'), after: null },
      { path: 'b/e.yaml', action: 'create', before: null, after: sha256('e') },
    ]);
    await overlay.write('b/d.yaml', 'D');
    expect((await overlay.plan()).find((item) => item.path === 'b/d.yaml')?.action).toBe('update');
    expect(overlay.kind).toBe('memory');
  });
});

describe('runTransaction', () => {
  it('stages, gates and commits through the journal', async () => {
    const dir = await root();
    const seen: string[] = [];
    const gate: GateHook = async (input) => {
      seen.push(input.mode, ...input.changes.map((change) => change.path));
      expect(new TextDecoder().decode(await input.after.read('api/x.yaml'))).toBe('x: 1\n');
      expect(await input.before.read('api/x.yaml')).toBeUndefined();
      return { ok: true };
    };
    const inputs = new Map([
      ['openapi.yaml', sha256(OLD_TREE['openapi.yaml'] ?? '')],
      ['new.yaml', null],
    ]);
    const result = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'migration',
      stage,
      gate,
      inputs,
      write: true,
    });
    expect(result.status).toBe('committed');
    expect(result.plan.map((item) => [item.path, item.action])).toEqual([
      ['api/x.yaml', 'create'],
      ['openapi.yaml', 'update'],
      ['types/T.yaml', 'delete'],
    ]);
    expect(seen).toEqual(['migration', 'api/x.yaml', 'openapi.yaml', 'types/T.yaml']);
    expect(await readTree(dir)).toEqual({
      'api/x.yaml': 'x: 1\n',
      'openapi.yaml': 'openapi: 3.1.0\ninfo: {}\n',
      'schemas/A.yaml': 'a: 1\n',
    });
    expect(result.id).toMatch(/^[0-9a-f]{16}$/);
    const again = await runTransaction({ root: dir, command: 'test', mode: 'migration', stage, write: true });
    expect(again.status).toBe('unchanged');
  });

  it('plans without writing', async () => {
    const dir = await root();
    const result = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'preserve',
      stage,
      write: false,
      base: new MemoryStore(OLD_TREE),
    });
    expect(result.status).toBe('planned');
    expect(await readTree(dir)).toEqual(OLD_TREE);
  });

  it('refuses on a gate refusal and on stale inputs', async () => {
    const dir = await root();
    const gateFinding = createFinding(CORE_REGISTRY.require('RT-001'), { template: 'exception' });
    const refused = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'planned',
      stage,
      gate: async () => ({ ok: false, findings: [gateFinding] }),
      write: true,
    });
    expect(refused.status).toBe('refused');
    expect(refused.findings.map((finding) => [finding.rule, finding.message.text])).toEqual([
      ['RT-006', 'The planned gate refused the result; nothing was written.'],
      ['RT-001', 'aspec failed internally.'],
    ]);
    const unstable = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'preserve',
      stage,
      replan: async () => 2,
      write: true,
    });
    expect(unstable.findings.map((finding) => [finding.rule, finding.message.template, finding.actual])).toEqual([
      ['RT-006', 'not-idempotent', 2],
    ]);
    const stable = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'preserve',
      stage,
      replan: async () => 0,
      write: false,
    });
    expect(stable.status).toBe('planned');
    const stale = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'planned',
      stage,
      inputs: new Map([['openapi.yaml', 'old-hash']]),
      write: true,
    });
    expect(stale.findings.map((finding) => [finding.rule, finding.actual])).toEqual([['RT-005', ['openapi.yaml']]]);
    expect(await readTree(dir)).toEqual(OLD_TREE);
    expect(GATE_MODES).toEqual(['planned', 'preserve', 'migration', 'resolution']);
  });

  it('recovers interrupted transactions first and reports them', async () => {
    const dir = await root();
    configureCrashpoints({ names: new Set(['txn-op-0']), mode: 'throw' });
    await expect(
      commitJournaled({ root: dir, id: 'old', command: 'apply', changes: [{ path: 'openapi.yaml', bytes: null }] }),
    ).rejects.toThrow();
    configureCrashpoints(undefined);
    const result = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'migration',
      stage: async () => undefined,
      write: true,
    });
    expect(result.status).toBe('unchanged');
    expect(result.findings[0]).toMatchObject({
      rule: 'RT-007',
      actual: { id: 'old', command: 'apply', action: 'rolled-back', files: ['openapi.yaml'] },
    });
    expect(await readFile(join(dir, 'openapi.yaml'), 'utf8')).toBe(OLD_TREE['openapi.yaml']);
    expect(await readTree(join(dir, TXN_FOLDER))).toEqual({});
  });

  it('refuses to write through a link out of the root', async () => {
    const dir = await root();
    const outside = await tempDir();
    await symlink(outside.path, join(dir, 'escape'));
    await mkdir(join(dir, 'deep'), { recursive: true });
    await writeFile(join(dir, 'deep', 'keep.yaml'), 'k');
    await expect(
      runTransaction({ root: dir, command: 'test', mode: 'migration', stage: writeOne('escape/a.yaml'), write: true }),
    ).rejects.toMatchObject({
      seed: { rule: 'RT-004', template: 'symlink-outside-root' },
    });
    const nested = await runTransaction({
      root: dir,
      command: 'test',
      mode: 'migration',
      stage: writeOne('deep/new/a/b.yaml'),
      write: true,
    });
    expect(nested.status).toBe('committed');
    expect(await readFile(join(dir, 'deep/new/a/b.yaml'), 'utf8')).toBe('x');
  });

  it('never writes through a link planted at the temporary file, in both durabilities', async () => {
    for (const atomicLargeTrees of [false, true]) {
      const dir = await root();
      const outside = await tempDir();
      const victim = join(outside.path, 'bashrc');
      await writeFile(victim, 'mine');
      await symlink(victim, join(dir, 'openapi.yaml.aspec-tmp'));
      const many = async (overlay: OverlayStore): Promise<void> => {
        await overlay.write('openapi.yaml', 'new: 1\n');
        if (atomicLargeTrees) for (let i = 0; i <= 1000; i += 1) await overlay.write(`bulk/f${i}.yaml`, 'b');
      };
      const result = await runTransaction({
        root: dir,
        command: 't',
        mode: 'migration',
        stage: many,
        write: true,
        atomicLargeTrees,
      });
      expect(result.status).toBe('committed');
      expect(await readFile(victim, 'utf8')).toBe('mine');
      expect((await lstat(join(dir, 'openapi.yaml'))).isSymbolicLink()).toBe(false);
      expect(await readFile(join(dir, 'openapi.yaml'), 'utf8')).toBe('new: 1\n');
    }
  });

  it('commits a case-only rename on any file system: the deletion first, the write never dropped', async () => {
    for (const atomicLargeTrees of [false, true]) {
      const dir = (await tempDir()).path;
      await writeTree(dir, { 'schemas/warehouse.yaml': 'w: 1\n', 'schemas/zone.yaml': 'z: 1\n' });
      const rename = async (overlay: OverlayStore): Promise<void> => {
        await overlay.remove('schemas/warehouse.yaml');
        await overlay.write('schemas/WAREHOUSE.yaml', 'w: 1\n');
        await overlay.remove('schemas/zone.yaml');
        await overlay.write('schemas/Zone.yaml', 'z: 2\n');
        if (atomicLargeTrees) for (let i = 0; i <= 1000; i += 1) await overlay.write(`bulk/f${i}.yaml`, 'b');
      };
      const result = await runTransaction({
        root: dir,
        command: 't',
        mode: 'migration',
        stage: rename,
        write: true,
        atomicLargeTrees,
      });
      expect(result.status).toBe('committed');
      const tree = await readTree(join(dir, 'schemas'));
      expect(tree).toEqual({ 'WAREHOUSE.yaml': 'w: 1\n', 'Zone.yaml': 'z: 2\n' });
    }
  });

  it('refuses a target that is a link out of the root (RT-004)', async () => {
    const dir = await root();
    const outside = await tempDir();
    const victim = join(outside.path, 'secret');
    await writeFile(victim, 'mine');
    await rm(join(dir, 'schemas', 'A.yaml'));
    await symlink(victim, join(dir, 'schemas', 'A.yaml'));
    await expect(
      runTransaction({ root: dir, command: 'test', mode: 'migration', stage: writeOne('schemas/A.yaml'), write: true }),
    ).rejects.toMatchObject({ seed: { rule: 'RT-004', template: 'symlink-outside-root' } });
    expect(await readFile(victim, 'utf8')).toBe('mine');
  });
});
