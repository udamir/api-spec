/**
 * E-30 cross-platform determinism probe. Plain Node 22+ with type stripping, no test framework and no native
 * dependencies, so the same file runs on the host and inside a Linux container:
 *
 *   node --experimental-transform-types --no-warnings scripts/e30-hashes.ts [--fs]
 *
 * Prints one JSON object: SHA-256 of every deterministic output (serializer, bundle, source maps, output-set manifest,
 * source digests, name encoding, compose), plus platform-specific observations under `platform` (never compared).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sha256, codePointCompare } from '../src/util/canon.ts';
import { serializeValue } from '../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../src/yaml/parse.ts';
import { lineMap } from '../src/yaml/linemap.ts';
import { rootContextForKind } from '../src/oas/context.ts';
import { classify, loadTree } from '../src/layout/tree.ts';
import { encodeName, foldKey } from '../src/layout/encode.ts';
import { exampleFileName, pascal, shorten } from '../src/layout/naming.ts';
import { FsStore, MemoryStore, sourceDigest } from '../src/store/store.ts';
import { bundleTree, preBundleCheck, writeOutputSet } from '../src/bundle/bundle.ts';
import { sampleTreeFiles } from '../test/harness/sampleTree.ts';
import { clean, operationValue, rng, schemaValue } from '../poc/E-01/gen.ts';
import { e07TreeFiles } from '../poc/E-07/fixture.ts';
import { composeTree, treeOf } from '../poc/E-09/fixtures.ts';
import { fsRoundTrip } from '../poc/E-03/fsRoundTrip.ts';

const out: Record<string, unknown> = {};
const h = (s: string | Uint8Array) => sha256(s);

// 1. serializer outputs (E-01): sample tree files re-serialized, generated corpus, line maps
{
  const files = sampleTreeFiles();
  const parts: string[] = [];
  for (const p of Object.keys(files).sort(codePointCompare)) {
    if (p === 'apispectree.yaml') continue;
    const parsed = parseYaml(files[p]!);
    const text = serializeValue(toValue(parsed), rootContextForKind(classify(p.slice(4), 'templates').kind), parsed.header);
    parts.push(`${p}\n${text}`);
  }
  out['serializer.sampleTree'] = h(parts.join('\0'));
  const r = rng(20260927);
  const corpus: string[] = [];
  for (let i = 0; i < 300; i++) corpus.push(serializeValue(clean(schemaValue(r)), 'Schema'));
  for (let i = 0; i < 60; i++) corpus.push(serializeValue(operationValue(r, i), 'Operation'));
  out['serializer.corpus'] = h(corpus.join('\0'));
  const big = serializeValue(operationValue(rng(14), 1, 200, 60), 'Operation');
  out['serializer.linemap'] = h(JSON.stringify([...lineMap(big, 'Operation')]));
  out['serializer.scalars'] = h(serializeValue({ examples: ['on', 'yes', '2026-09-27', '1e3', '0x10', 'a\nb\n\n', 'x ', 'é', 'İ', 'ı', 'ß'] }, 'Schema'));
}

// 2. names (E-03)
{
  const r = rng(303);
  const names: string[] = [];
  for (let i = 0; i < 2000; i++) {
    let s = '';
    const n = 1 + Math.floor(r() * 10);
    for (let j = 0; j < n; j++) s += String.fromCodePoint([0x41, 0x61, 0x30, 0x2e, 0x20, 0xe9, 0x130, 0x131, 0x4e2d, 0x1f680][Math.floor(r() * 10)]! + Math.floor(r() * 3));
    names.push(s);
  }
  out['names.encoded'] = h(names.map((n) => `${encodeName(n, 'operationId')}\t${foldKey(encodeName(n, 'operationId'))}`).join('\n'));
  const sorted = [...names].sort(codePointCompare);
  out['names.sortedCodePoint'] = h(sorted.join('\n'));
  out['names.pascal'] = h(['v1GetUserList', 'users.list', 'get-user_v2', '2fa-verify', 'iİıI'.replace(/[^\x00-\x7f]/g, ''), 'title'].map(pascal).join(','));
  out['names.shorten'] = h(JSON.stringify(shorten(['V1ListCustomerInvoices', 'Response', 'Data', 'Item', 'Lines', 'Item', 'Tax', 'Rates', 'Item', 'Jurisdiction'])));
  out['names.example'] = h(exampleFileName('response-200', 'Application/JSON; charset=UTF-8', 'Default', new Set()));
}

// 3. bundle outputs (E-07, E-09) and the output set
{
  const files = e07TreeFiles();
  const tree = await loadTree(new MemoryStore(files));
  const render = await bundleTree(tree, { allof: 'merge' });
  const gen = await bundleTree(tree, { allof: 'keep' });
  const json = await bundleTree(tree, { allof: 'merge', format: 'json', stampSource: true });
  out['bundle.render'] = h(render.text);
  out['bundle.generator'] = h(gen.text);
  out['bundle.json'] = h(json.text);
  out['bundle.sourcemap'] = h(JSON.stringify(render.sourceMap('orders-api.yaml')));
  out['sourceDigest.memory'] = render.sourceDigest;
  const tmp = mkdtempSync(join(tmpdir(), 'apicli-e30-'));
  try {
    const dist = join(tmp, 'dist');
    await writeOutputSet(tree, dist, [
      { name: 'render', file: 'orders-api.yaml', text: render.text, sourceMap: render.sourceMap('orders-api.yaml') },
      { name: 'generator', file: 'orders-api.generator.yaml', text: gen.text },
    ]);
    out['outputSet'] = h(readdirSync(dist).sort(codePointCompare).map((f) => `${f}\t${h(readFileSync(join(dist, f)))}`).join('\n'));
    // checkouts: autocrlf=false gives the same raw bytes; autocrlf=true is caught by an IN rule
    const repo = join(tmp, 'repo');
    for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), c); }
    const env = { ...process.env, GIT_AUTHOR_NAME: 'poc', GIT_AUTHOR_EMAIL: 'poc@example.com', GIT_COMMITTER_NAME: 'poc', GIT_COMMITTER_EMAIL: 'poc@example.com', GIT_CONFIG_NOSYSTEM: '1', HOME: tmp, GIT_COMMITTER_DATE: '2026-09-27T23:30:00+02:00', GIT_AUTHOR_DATE: '2026-09-27T23:30:00+02:00' };
    const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' });
    git(repo, ['init', '-q']);
    git(repo, ['config', 'core.autocrlf', 'false']);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'tree']);
    git(tmp, ['-c', 'core.autocrlf=false', 'clone', '-q', repo, join(tmp, 'lf')]);
    git(tmp, ['-c', 'core.autocrlf=true', 'clone', '-q', repo, join(tmp, 'crlf')]);
    out['sourceDigest.checkoutLf'] = await sourceDigest(new FsStore(join(tmp, 'lf')), 'api', 'apispectree.yaml');
    const crlfTree = await loadTree(new FsStore(join(tmp, 'crlf')));
    const crlfFindings = preBundleCheck(crlfTree).filter((f) => f.rule === 'IN-001' && f.message.template === 'line-endings').length;
    out['autocrlf.detected'] = crlfFindings === [...crlfTree.files.values()].filter((f) => f.path.endsWith('.yaml')).length && crlfFindings > 0;
    // reference date from the committer timestamp (UTC calendar date), independent of the host time zone
    const ct = Number(git(repo, ['log', '-1', '--format=%ct']).trim());
    out['referenceDate.utc'] = new Date(ct * 1000).toISOString().slice(0, 10);
    out['referenceDate.committerIso'] = git(repo, ['log', '-1', '--format=%cI']).trim();
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// 4. compose (E-09): hierarchy flattening and origins
{
  const t = await treeOf({
    Pet: { type: 'object', required: ['petType'], properties: { petType: { type: 'string' } }, discriminator: { propertyName: 'petType', mapping: { cat: './Cat.yaml', dog: './Dog.yaml' } } },
    Cat: { allOf: [{ $ref: './Pet.yaml' }, { properties: { meow: { type: 'boolean' } } }] },
    Dog: { allOf: [{ $ref: './Pet.yaml' }, { properties: { bark: { type: 'boolean', description: 'Ärger' } } }] },
    Union: { oneOf: [{ $ref: './Cat.yaml' }, { $ref: './Dog.yaml' }], discriminator: { propertyName: 'petType' } },
  }, 'Union');
  const r = await composeTree(t);
  out['compose.value'] = h(serializeValue(r.value, 'OpenAPI'));
  out['compose.origins'] = h(JSON.stringify(r.origins.entries()));
}

// platform observations (not compared)
const platform: Record<string, unknown> = { os: process.platform, arch: process.arch, node: process.version, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: Intl.DateTimeFormat().resolvedOptions().locale };
// negative controls: what locale- or zone-dependent code would have produced
platform['control.localeCompareOrder'] = ['i', 'İ', 'ı', 'I', 'z', 'ä', 'a'].sort((a, b) => a.localeCompare(b)).join('');
platform['control.localeLower'] = 'TITLE'.toLocaleLowerCase();
platform['control.localDate'] = new Date(Date.UTC(2026, 8, 27, 22, 30)).toLocaleDateString();
if (process.argv.includes('--fs')) {
  const names = ['v1GetUser', 'V1getuser', 'Order', 'order', '%41ux', '%61ux', ...Array.from({ length: 200 }, (_, i) => encodeName(`op ${i} é`, 'operationId'))];
  platform['fs'] = fsRoundTrip(names);
}
process.stdout.write(JSON.stringify({ hashes: out, platform }, null, 2) + '\n');
