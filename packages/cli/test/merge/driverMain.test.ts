import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vite-plus/test';
import { tempDir } from '../support/tempDir.ts';

describe('driverMain', () => {
  it('binds the driver to argv, the environment, stderr and the exit code', async () => {
    const dir = (await tempDir()).path;
    await writeFile(join(dir, 'O'), 'a: 1\n');
    await writeFile(join(dir, 'A'), 'a: 2\n');
    await writeFile(join(dir, 'B'), 'a: 3\n');
    const argv = process.argv;
    const exitCode = process.exitCode;
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    process.argv = ['node', 'aspec-merge-file', join(dir, 'O'), join(dir, 'A'), join(dir, 'B'), 'x.yaml'];
    try {
      await import('../../src/merge/driverMain.ts');
      expect(process.exitCode).toBe(1);
      expect(stderr).toHaveBeenCalledWith('aspec-merge-file: x.yaml: 1 conflict(s)\n');
      expect(await readFile(join(dir, 'A'), 'utf8')).toContain('<<<<<<< current\n');
    } finally {
      process.argv = argv;
      process.exitCode = exitCode;
      stderr.mockRestore();
    }
  });
});
