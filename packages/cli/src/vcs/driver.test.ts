import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { tempDir } from '../../test/support/tempDir.ts';
import { driverCommand, gitCommonDir, runDriver } from './index.ts';

const files = { ancestor: '/t/O', current: "/t/it's A", other: '/t/B', path: 'schemas/A.yaml' };

describe('merge driver runs', () => {
  it('replaces the placeholders with quoted paths', () => {
    expect(driverCommand('d %O %A %B %P %L %X', files)).toBe("d '/t/O' '/t/it'\\''s A' '/t/B' 'schemas/A.yaml' '7' %X");
  });

  it('runs a driver through the shell and reports its exit code', async () => {
    const dir = (await tempDir()).path;
    expect(await runDriver('exit 0', files, dir)).toBe(0);
    expect(await runDriver('test %P = schemas/A.yaml && exit 3', files, dir)).toBe(3);
    expect(await runDriver('kill -9 $$', files, dir)).toBe(1);
    expect(await runDriver('exit 0', files, join(dir, 'missing'))).toBe(127);
  });

  it('finds the common git directory', async () => {
    const repo = await gitSandbox();
    expect(await gitCommonDir(repo)).toBe(join(repo.dir, '.git'));
  });
});
