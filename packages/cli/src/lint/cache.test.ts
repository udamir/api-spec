import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { json } from '../../test/support/json.ts';
import { treeDir, withFiles } from '../../test/support/lint.ts';
import { isJsonArray } from '../util/index.ts';
import { runCli } from '../../test/support/runCli.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import { ordersFiles } from '../../test/support/tree.ts';
import { CHECK_CACHE_DIR, NO_CACHE, cacheKey, cached, fileCheckCache } from './cache.ts';

describe('the check cache store', () => {
  it('keys a result by kind, content and aspec version, the same for equal values', () => {
    const value = { b: 1, a: [1, 2] };
    expect(cacheKey('engine', value)).toBe(cacheKey('engine', { a: [1, 2], b: 1 }));
    expect(cacheKey('engine', value)).toBe(cacheKey('engine', value));
    expect(cacheKey('values', value)).not.toBe(cacheKey('engine', value));
    expect(cacheKey('engine', 'x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads back what it wrote; a missing, unparsable or foreign entry is a miss; a failed write is ignored', async () => {
    const root = (await tempDir()).path;
    const cache = fileCheckCache(root);
    expect(cache.read('engine', 'k')).toBeUndefined();
    cache.write('engine', 'k', [{ code: 'x' }]);
    expect(cache.read('engine', 'k')).toEqual([{ code: 'x' }]);
    expect(await readdir(join(root, CHECK_CACHE_DIR, 'engine'))).toEqual(['k.json']);
    await writeFile(join(root, CHECK_CACHE_DIR, 'engine', 'k.json'), '{');
    expect(cache.read('engine', 'k')).toBeUndefined();
    await writeFile(join(root, CHECK_CACHE_DIR, 'engine', 'k.json'), `${'['.repeat(600)}${']'.repeat(600)}`);
    expect(cache.read('engine', 'k')).toBeUndefined();
    const blocked = (await tempDir()).path;
    await writeFile(join(blocked, '.aspec'), 'a file where the folder goes');
    expect(() => fileCheckCache(blocked).write('engine', 'k', 1)).not.toThrow();
    expect(NO_CACHE.read('engine', 'k')).toBeUndefined();
    expect(NO_CACHE.write('engine', 'k', 1)).toBeUndefined();
  });

  it('computes on a miss or a rejected entry and writes the result back', async () => {
    const root = (await tempDir()).path;
    const cache = fileCheckCache(root);
    let computed = 0;
    const steps = {
      compute: () => {
        computed += 1;
        return 7;
      },
      accept: (value: unknown) => (typeof value === 'number' ? value : undefined),
      store: (value: number) => value,
    };
    const at = { kind: 'values', input: { a: 1 } };
    expect(await cached(cache, at, steps)).toBe(7);
    expect(await cached(cache, at, steps)).toBe(7);
    expect(computed).toBe(1);
    cache.write('values', cacheKey('values', { a: 1 }), 'not a number');
    expect(await cached(cache, at, steps)).toBe(7);
    expect(computed).toBe(2);
  });
});

/** A tree with an engine finding (no summary) and an example that does not validate (EX-005). */
function findingTree(): Record<string, string> {
  const shared = ordersFiles('shared');
  const order = (shared['schemas/Order.yaml'] ?? '').replace('- Leave at the door', '- 12');
  const get = (shared['api/orders/getOrder.yaml'] ?? '').replace('summary: Get an order\n', '');
  return { ...withFiles(shared, { 'schemas/Order.yaml': order, 'api/orders/getOrder.yaml': get }) };
}

async function cacheFiles(dir: string): Promise<string[]> {
  const kinds = await readdir(join(dir, CHECK_CACHE_DIR)).catch(() => []);
  const nested = await Promise.all(
    kinds.map(async (kind) => (await readdir(join(dir, CHECK_CACHE_DIR, kind))).map((file) => `${kind}/${file}`)),
  );
  return nested.flat();
}

describe('aspec check with and without the cache (AD §11.2)', () => {
  const trees: readonly (readonly [string, () => Record<string, string>])[] = [
    ['orders shared', () => ({ ...ordersFiles('shared') })],
    ['orders isolated', () => ({ ...ordersFiles('isolated') })],
    ['orders with findings', findingTree],
  ];

  for (const [name, files] of trees)
    it(`gives a byte-identical report cold, warm and with --no-cache: ${name}`, async () => {
      const dir = await treeDir(files());
      const args = ['check', '--as-of', '2026-01-01', '--report', 'json'];
      const cold = await runCli(args, dir);
      const written = await cacheFiles(dir);
      expect(written.map((file) => file.split('/')[0])).toEqual(['engine', 'values-v2']);
      const warm = await runCli(args, dir);
      const uncached = await runCli([...args, '--no-cache'], dir);
      expect(warm.stdout).toBe(cold.stdout);
      expect(warm.exitCode).toBe(cold.exitCode);
      expect(uncached.stdout.replace(/,\n\s*"--no-cache"/, '')).toBe(cold.stdout);
      expect(await cacheFiles(dir)).toEqual(written);
    });

  it('reads the cache on a warm run, and --no-cache neither reads nor writes it', async () => {
    const dir = await treeDir(findingTree());
    const args = ['check', '--as-of', '2026-01-01', '--report', 'json'];
    const cold = await runCli(args, dir);
    expect(cold.report?.findings.map((finding) => finding.rule)).toEqual(expect.arrayContaining(['EX-005', 'OA-011']));
    for (const file of await cacheFiles(dir)) {
      const path = join(dir, CHECK_CACHE_DIR, file);
      const text = await readFile(path, 'utf8');
      // forge the cached results: no engine problem, every value valid
      await writeFile(
        path,
        file.startsWith('engine/')
          ? '[]\n'
          : text
              .replaceAll(/\{"keyword":"[^"]*","pointer":"[^"]*"\}/g, '')
              .replaceAll('[,', '[')
              .replaceAll(',]', ']'),
      );
    }
    const forged = await runCli(args, dir);
    expect(forged.report?.findings.map((finding) => finding.rule)).not.toContain('OA-011');
    const uncached = await runCli([...args, '--no-cache'], dir);
    expect(uncached.report?.findings).toEqual(cold.report?.findings);
    const fresh = await treeDir(findingTree());
    await runCli([...args, '--no-cache'], fresh);
    expect(await cacheFiles(fresh)).toEqual([]);
  });

  it('recomputes a values entry with an element that is not an outcome', async () => {
    const dir = await treeDir(findingTree());
    const args = ['check', '--as-of', '2026-01-01', '--report', 'json'];
    const cold = await runCli(args, dir);
    const [values = ''] = (await cacheFiles(dir)).filter((file) => file.startsWith('values-v2/'));
    const path = join(dir, CHECK_CACHE_DIR, values);
    const entry = json(await readFile(path, 'utf8'));
    if (!isJsonArray(entry)) throw new Error('not a list');
    for (const element of [
      7,
      [1],
      [{ pointer: '/a', keyword: 1 }],
      [{ pointer: '', keyword: 'required', property: 1 }],
    ]) {
      await writeFile(path, JSON.stringify([element, ...entry.slice(1)]));
      expect((await runCli(args, dir)).stdout, JSON.stringify(element)).toBe(cold.stdout);
    }
  });

  it('accepts null for a schema that does not compile', async () => {
    const dir = await treeDir({ ...ordersFiles('shared') });
    const args = ['check', '--as-of', '2026-01-01', '--report', 'json'];
    const cold = await runCli(args, dir);
    const [values = ''] = (await cacheFiles(dir)).filter((file) => file.startsWith('values-v2/'));
    const path = join(dir, CHECK_CACHE_DIR, values);
    expect(await readFile(path, 'utf8')).toBe('[[]]\n');
    await writeFile(path, '[null]\n');
    expect((await runCli(args, dir)).stdout).toBe(cold.stdout);
  });

  it('recomputes an entry whose shape is not a result', async () => {
    const dir = await treeDir(findingTree());
    const args = ['check', '--as-of', '2026-01-01', '--report', 'json'];
    const cold = await runCli(args, dir);
    const shapes = ['{}', '[1]', '[{"code":1}]', '[[{"pointer":1}]]', '[7]', 'null'];
    for (const shape of shapes) {
      for (const file of await cacheFiles(dir)) await writeFile(join(dir, CHECK_CACHE_DIR, file), shape);
      expect((await runCli(args, dir)).stdout, shape).toBe(cold.stdout);
    }
  });

  it('is used by the check stage of bundle', async () => {
    const dir = await treeDir({ ...ordersFiles('shared') });
    const run = await runCli(['bundle'], dir);
    expect(run.exitCode).toBe(0);
    expect((await cacheFiles(dir)).map((file) => file.split('/')[0])).toEqual(['engine', 'values-v2']);
  });
});
