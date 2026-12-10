import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { STORE_FILES, decodeText, storeContract } from '../support/storeContract.ts';
import { tempDir } from '../support/tempDir.ts';
import { AspecError } from '../../src/util/index.ts';
import { FsStore } from '../../src/store/index.ts';

describe('FsStore', () => {
  it('meets the store contract, skips .git and writes atomically', async () => {
    const dir = await tempDir();
    const store = new FsStore(dir.path);
    for (const [path, content] of Object.entries(STORE_FILES)) await store.write(path, content);
    await mkdir(join(dir.path, '.git'));
    await writeFile(join(dir.path, '.git', 'HEAD'), 'x');
    await storeContract(store);
    expect(await store.read('a')).toBeUndefined();
    expect(await store.read('b.yaml/x')).toBeUndefined();
    await store.write('new/deep/file.yaml', 'n');
    expect(await readdir(join(dir.path, 'new', 'deep'))).toEqual(['file.yaml']);
    await store.remove('new/deep/file.yaml');
    await store.remove('new/deep/file.yaml');
    await store.remove('gone/folder/file.yaml');
    expect(await store.read('new/deep/file.yaml')).toBeUndefined();
    expect(store.kind).toBe('fs');
  });

  it('lists an empty or missing root as empty', async () => {
    const dir = await tempDir();
    expect(await new FsStore(join(dir.path, 'missing')).list()).toEqual([]);
  });

  it('follows links inside the root and refuses links out of it', async () => {
    const outside = await tempDir();
    await writeFile(join(outside.path, 'secret.yaml'), 'secret');
    const dir = await tempDir();
    const store = new FsStore(dir.path);
    await store.write('real/file.yaml', 'inside');
    await symlink(join(dir.path, 'real', 'file.yaml'), join(dir.path, 'link-in.yaml'));
    await symlink(join(outside.path, 'secret.yaml'), join(dir.path, 'link-out.yaml'));
    await symlink(join(dir.path, 'real'), join(dir.path, 'linked-folder'));
    await symlink(outside.path, join(dir.path, 'escape'));
    await symlink(join(dir.path, 'nowhere'), join(dir.path, 'dangling.yaml'));

    expect(await store.list()).toEqual(['link-in.yaml', 'real/file.yaml']);
    expect(decodeText(await store.read('link-in.yaml'))).toBe('inside');
    await expect(store.read('link-out.yaml')).rejects.toMatchObject({ seed: { template: 'symlink-outside-root' } });
    await expect(store.read('escape/secret.yaml')).rejects.toMatchObject({ condition: 'config' });
    await expect(store.write('escape/new.yaml', 'x')).rejects.toMatchObject({ condition: 'config' });
    await expect(store.remove('escape/secret.yaml')).rejects.toMatchObject({ condition: 'config' });
    await expect(store.list('escape')).rejects.toMatchObject({ condition: 'config' });
    expect(await store.list('linked-folder')).toEqual(['linked-folder/file.yaml']);
    expect(await store.read('dangling.yaml')).toBeUndefined();
  });

  it('propagates unexpected file-system errors', async () => {
    const dir = await tempDir();
    const store = new FsStore(dir.path);
    await store.write('a.yaml', 'a');
    await expect(store.write('a.yaml/b.yaml', 'x')).rejects.not.toBeInstanceOf(AspecError);
  });
});
