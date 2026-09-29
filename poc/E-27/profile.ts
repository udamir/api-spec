/**
 * E-27 profiling driver for the slowest stages. Run:
 *   node --expose-gc --cpu-prof --cpu-prof-dir=<dir> --import tsx poc/E-27/profile.ts <stage> [ops] [schemas]
 * then: node --import tsx poc/E-27/profile.ts summarize <dir> <label>
 * stage: bundle (bundleOutputs, both outputs with text) | check (runCheck, no cache) | check-cold / check-warm / check-staged
 * (parse + lint caches in <tree>/.apispectree-prof-cache: cold clears it, warm reuses it, staged changes one operation
 * file first) | review (runReview of a 30-operation working-tree change against HEAD; needs E27_DIR to be a git
 * repository) | load (loadTree from disk) | serialize (canonical serialization of the assembled document) | read (file
 * reads only) | memory (heap after load, after releasing ASTs, without text; writes memory.json next to the profiles)
 * The tree is generated into E27_DIR (reused when it already exists).
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generateTree, writeTree } from '../../test/harness/treeGen.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { FsStore } from '../../src/store/store.ts';
import { assemble } from '../../src/assemble/assemble.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';

const [stage = 'load', ops = '5000', schemas = '50000'] = process.argv.slice(2);
if (stage === 'summarize') { console.log(summarize(ops, schemas)); process.exit(0); }
const dir = process.env.E27_DIR ?? join(process.cwd(), 'poc', 'scratch', `e27-tree-${ops}-${schemas}`);
if (!existsSync(join(dir, 'apispectree.yaml'))) writeTree(dir, generateTree({ operations: Number(ops), schemaFiles: Number(schemas), seed: 27 }));
const gc = (globalThis as { gc?: () => void }).gc;
const heap = () => { gc?.(); gc?.(); return Math.round(process.memoryUsage().heapUsed / 2 ** 20); };
const t = (label: string, t0: number) => console.log(`${label}: ${Math.round(performance.now() - t0)} ms`);

if (stage === 'read') {
  const store = new FsStore(dir);
  let t0 = performance.now();
  const paths = await store.list('api');
  t('list', t0);
  t0 = performance.now();
  for (const p of paths) await store.read(p);
  t('sequential FsStore.read (lstat + readFile)', t0);
  t0 = performance.now();
  for (let i = 0; i < paths.length; i += 64) await Promise.all(paths.slice(i, i + 64).map((p) => readFile(join(dir, p))));
  t('parallel readFile x64', t0);
  t0 = performance.now();
  for (const p of paths) readFileSync(join(dir, p));
  t('readFileSync', t0);
  t0 = performance.now();
  for (const p of paths) toValue(parseYaml(readFileSync(join(dir, p), 'utf8')));
  t('readFileSync + parseYaml + toValue', t0);
} else if (stage === 'load') {
  const t0 = performance.now();
  const tree = await loadTree(new FsStore(dir));
  t('loadTree', t0);
  console.log('findings', tree.findings.length);
} else if (stage === 'serialize') {
  const tree = await loadTree(new FsStore(dir));
  const a = assemble(tree);
  const t0 = performance.now();
  const s = serializeValue(a.doc, 'OpenAPI');
  t('serializeValue(assembled)', t0);
  console.log('bytes', s.length);
} else if (stage === 'check') {
  const tree = await loadTree(new FsStore(dir));
  const { runCheck } = await import('../../src/lint/check.ts' as string) as { runCheck: (t: unknown, o?: object) => Promise<{ findings: unknown[] }> };
  const t0 = performance.now();
  const r = await runCheck(tree, { noCache: true });
  t('runCheck (no cache)', t0);
  console.log('findings', r.findings.length);
} else if (stage === 'check-cold' || stage === 'check-warm' || stage === 'check-staged') {
  const { ParseCache } = await import('../../src/layout/parseCache.ts');
  const { rmSync } = await import('node:fs');
  const cacheDir = join(dir, '.apispectree-prof-cache');
  if (stage === 'check-cold') rmSync(cacheDir, { recursive: true, force: true });
  let changed: string[] | undefined;
  if (stage === 'check-staged') {
    const first = (await new FsStore(dir).list('api')).find((p) => p.endsWith('/operation.yaml'))!;
    const before = readFileSync(join(dir, first), 'utf8');
    writeFileSync(join(dir, first), before.replace(/^summary: (.*)$/m, 'summary: $1 (profiled)'));
    process.on('exit', () => writeFileSync(join(dir, first), before));
    changed = [first];
  }
  const t0 = performance.now();
  const tree = await loadTree(new FsStore(dir), { parseCache: new ParseCache(cacheDir) });
  const { runCheck } = await import('../../src/lint/check.ts' as string) as { runCheck: (t: unknown, o?: object) => Promise<{ findings: unknown[] }> };
  const r = await runCheck(tree, { cacheDir, ...(changed ? { changedFiles: changed } : {}) });
  t(stage, t0);
  console.log('findings', r.findings.length);
} else if (stage === 'review') {
  const { runReview } = await import('../../src/review/review.ts');
  const t0 = performance.now();
  const r = await runReview({ cwd: dir, base: 'HEAD', blobCache: false });
  t('runReview', t0);
  console.log(JSON.stringify(r.stats.phases));
} else if (stage === 'bundle') {
  const tree = await loadTree(new FsStore(dir));
  const { bundleOutputs } = await import('../../src/bundle/bundle.ts');
  const t0 = performance.now();
  const rs = await bundleOutputs(tree, [{ allof: 'merge' }, { allof: 'keep' }]);
  for (const r of rs) void r.text;
  t('bundleOutputs(render, generator)', t0);
} else if (stage === 'memory') {
  const h0 = heap();
  const tree = await loadTree(new FsStore(dir), { keepAsts: true });
  const h1 = heap();
  tree.releaseAsts();
  const h2 = heap();
  for (const f of tree.files.values()) { f.text = ''; f.bytes = new Uint8Array(0); }
  const h3 = heap();
  const out = JSON.stringify({ baselineMiB: h0, afterLoadWithAstsMiB: h1, afterReleaseAstsMiB: h2, withoutTextAndBytesMiB: h3, files: tree.files.size });
  if (process.env.E27_PROFILE_DIR) writeFileSync(join(process.env.E27_PROFILE_DIR, 'memory.json'), out + '\n');
  console.log(out);
}

/** `summarize <profile-dir> <label>`: self time by function of the newest .cpuprofile, written to summary-<label>.txt. */
export function summarize(profDir: string, label: string): string {
  const files = readdirSync(profDir).filter((f) => f.endsWith('.cpuprofile')).sort();
  const prof = JSON.parse(readFileSync(join(profDir, files[files.length - 1]!), 'utf8')) as { nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[]; samples: number[]; timeDeltas: number[] };
  const byId = new Map(prof.nodes.map((n) => [n.id, n]));
  const self = new Map<string, number>();
  prof.samples.forEach((id, i) => {
    const n = byId.get(id)!;
    const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.replace(/^.*node_modules\/\.pnpm\/[^/]+\/node_modules\//, '').replace(/^file:\/\/.*apicli\//, '')}:${n.callFrame.lineNumber + 1}`;
    self.set(k, (self.get(k) ?? 0) + (prof.timeDeltas[i] ?? 0));
  });
  const total = [...self.values()].reduce((a, b) => a + b, 0);
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, us]) => `${(us / 1000).toFixed(0).padStart(7)} ms ${((us / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
  // inclusive time of apicli functions (a stage's cost including its callees)
  const parent = new Map<number, number>();
  for (const n of prof.nodes as { id: number; children?: number[] }[]) for (const c of n.children ?? []) parent.set(c, n.id);
  const incl = new Map<string, number>();
  prof.samples.forEach((id, i) => {
    const seen = new Set<string>();
    for (let x: number | undefined = id; x !== undefined; x = parent.get(x)) {
      const n = byId.get(x)!;
      if (!n.callFrame.url.includes('/src/')) continue;
      const k = `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.replace(/^file:\/\/.*apicli\//, '')}`;
      if (seen.has(k)) continue;
      seen.add(k);
      incl.set(k, (incl.get(k) ?? 0) + (prof.timeDeltas[i] ?? 0));
    }
  });
  const inclTop = [...incl].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, us]) => `${(us / 1000).toFixed(0).padStart(7)} ms ${((us / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
  const text = `total sampled ${(total / 1000).toFixed(0)} ms\n\nself time\n` + top.join('\n') + '\n\ninclusive time (apicli functions)\n' + inclTop.join('\n') + '\n';
  writeFileSync(join(profDir, `summary-${label}.txt`), text);
  return text;
}
