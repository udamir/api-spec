/**
 * Fetch the POC corpus (DD Appendix D) into `test/corpus/cache/` with a licence file next to each contract.
 * Network is used only here. Run: `npx tsx test/corpus/fetch.ts [--force]`.
 * The contracts are not committed; `LICENSES.md` records where each comes from and under which licence.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { CACHE_DIR, CORPUS, cachedPath } from './corpus.ts';

const force = process.argv.includes('--force');

async function get(url: string): Promise<Buffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}

async function main(): Promise<void> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const index: Record<string, unknown>[] = [];
  for (const e of CORPUS) {
    const target = cachedPath(e);
    let status = 'cached';
    try {
      if (force || !existsSync(target)) {
        writeFileSync(target, await get(e.url));
        status = 'fetched';
      }
      const licFile = join(CACHE_DIR, `${e.id}.LICENSE.txt`);
      if (force || !existsSync(licFile)) {
        let lic: string;
        try { lic = (await get(e.licenseUrl)).toString('utf8'); } catch (err) { lic = `Licence file could not be fetched (${String(err)}). Declared licence: ${e.license}.\n`; }
        writeFileSync(licFile, `Source: ${e.url}\nLicence source: ${e.licenseUrl}\n\n${lic}`);
      }
    } catch (err) {
      status = `failed: ${String(err)}`;
    }
    const sha = existsSync(target) ? createHash('sha256').update(await import('node:fs').then((m) => m.readFileSync(target))).digest('hex') : undefined;
    index.push({ id: e.id, file: e.file, url: e.url, status, sha256: sha });
    console.log(`${e.id}: ${status}`);
  }
  writeFileSync(join(CACHE_DIR, 'index.json'), JSON.stringify(index, null, 2) + '\n');
}

await main();
