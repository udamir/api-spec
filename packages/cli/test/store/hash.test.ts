import { describe, expect, it } from 'vite-plus/test';
import { STORE_FILES } from '../support/storeContract.ts';
import { MemoryStore, digestFiles, gitBlobId, mapLimit, readAll, storeDigest } from '../../src/store/index.ts';

describe('hashes and bulk reads', () => {
  it('computes git blob ids and order-independent digests', async () => {
    expect(gitBlobId(new TextEncoder().encode('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    const a = { path: 'a', bytes: new Uint8Array([1]) };
    const b = { path: 'b', bytes: new Uint8Array([2]) };
    expect(digestFiles([b, a])).toBe(digestFiles([a, b]));
    expect(digestFiles([a])).not.toBe(digestFiles([b]));
    const store = new MemoryStore(STORE_FILES);
    expect(await storeDigest(store)).toBe(await storeDigest(new MemoryStore({ ...STORE_FILES })));
    expect(await storeDigest(store, ['b.yaml'])).toBe(digestFiles([{ path: 'b.yaml', bytes: new Uint8Array([98]) }]));
  });

  it('reads in bounded parallel and keeps order', async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapLimit([5, 1, 3, 2], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, n));
      inFlight--;
      return n * 10;
    });
    expect(results).toEqual([50, 10, 30, 20]);
    expect(peak).toBe(2);
    expect(await mapLimit([], 4, async (n: number) => n)).toEqual([]);
    const entries = await readAll(new MemoryStore(STORE_FILES), ['b.yaml', 'missing', 'C.yaml']);
    expect(entries.map((entry) => entry.path)).toEqual(['b.yaml', 'C.yaml']);
  });
});
