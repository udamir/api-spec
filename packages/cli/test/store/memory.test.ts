import { describe, expect, it } from 'vite-plus/test';
import { STORE_FILES, decodeText, storeContract } from '../support/storeContract.ts';
import { AspecError } from '../../src/util/index.ts';
import { MemoryStore } from '../../src/store/index.ts';

describe('MemoryStore', () => {
  it('meets the store contract and writes', async () => {
    const store = new MemoryStore(STORE_FILES);
    await storeContract(store);
    await store.write('c.yaml', new Uint8Array([104, 105]));
    expect(decodeText(await store.read('c.yaml'))).toBe('hi');
    await store.remove('c.yaml');
    await store.remove('c.yaml');
    expect(await store.read('c.yaml')).toBeUndefined();
    expect(store.kind).toBe('memory');
    expect(() => new MemoryStore({ '/abs': 'x' })).toThrow(AspecError);
  });
});
