import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';
import { runDriver } from '../../src/merge/driver.ts';

vi.mock('../../src/merge/file.ts', () => ({
  mergeFile: () => {
    throw new Error('defect');
  },
}));

describe('runDriver when the semantic merge fails', () => {
  it('falls back to the line merge (MG-009 internal) and still exits 0 or 1', async () => {
    const dir = (await tempDir()).path;
    await writeFile(join(dir, 'O'), 'a: 1\nx: 0\ny: 0\nb: 1\n');
    await writeFile(join(dir, 'A'), 'a: 2\nx: 0\ny: 0\nb: 1\n');
    await writeFile(join(dir, 'B'), 'a: 1\nx: 0\ny: 0\nb: 2\n');
    const outcome = await runDriver(
      { base: 'O', current: 'A', incoming: 'B', markerSize: 7, inner: false },
      { cwd: dir, env: {} },
    );
    expect(outcome).toMatchObject({ exitCode: 0, fallback: 'internal', clean: true });
    expect(await readFile(join(dir, 'A'), 'utf8')).toBe('a: 2\nx: 0\ny: 0\nb: 2\n');
  });
});
