/** The FileStore contract every store implementation must meet, and its fixture files. */
import { expect } from 'vite-plus/test';
import type { FileStore } from '../../src/store/index.ts';
import { AspecError } from '../../src/util/index.ts';

export const decodeText = (bytes: Uint8Array | undefined): string | undefined =>
  bytes === undefined ? undefined : new TextDecoder().decode(bytes);

export async function storeContract(store: FileStore): Promise<void> {
  expect(await store.list()).toEqual(['C.yaml', 'a/x.yaml', 'a/y/z.yaml', 'b.yaml']);
  expect(await store.list('a')).toEqual(['a/x.yaml', 'a/y/z.yaml']);
  expect(await store.list('a/')).toEqual(['a/x.yaml', 'a/y/z.yaml']);
  expect(await store.list('nope')).toEqual([]);
  expect(decodeText(await store.read('a/y/z.yaml'))).toBe('z');
  expect(await store.read('missing.yaml')).toBeUndefined();
  await expect(store.read('../escape')).rejects.toBeInstanceOf(AspecError);
}

export const STORE_FILES = { 'b.yaml': 'b', 'C.yaml': 'C', 'a/x.yaml': 'x', 'a/y/z.yaml': 'z' };
