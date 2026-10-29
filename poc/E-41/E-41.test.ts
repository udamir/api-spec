import { beforeAll, describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { measure, note, tempDir, REPO_ROOT } from '../lib.ts';
import { checkTarget } from '../../src/workflow/check.ts';
import { mergeFile, conflictId, DERIVED_STAMP_KEY } from '../../src/merge/engine.ts';
import { runCheck } from '../../src/lint/check.ts';
import { gitattributesLines } from '../../src/vcs/install.ts';
import { canonicalJson } from '../../src/util/canon.ts';
import { parse } from 'yaml';
import { commitFiles, edit, filesAtRev, P, prepareIn, put, textFor, treeOf, wideFiles, type Files } from '../E-54/wlib.ts';

const E = 'E-41';
let driver = '';
beforeAll(async () => {
  const { buildMergeDriver } = await import('../../build.mjs');
  driver = await buildMergeDriver(join(tempDir('aspec-e41-'), 'aspec-merge-file.mjs'));
}, 120_000);

const addField = (f: Files, name: string, record = 'eurusd') => edit(edit(f, P.core, (v) => { v.properties[name] = { type: 'string', maxLength: 64 }; return v; }), P.coreExamples, (v) => { v[record][name] = 'x'; return v; });
async function sandbox(base: Files): Promise<GitSandbox> {
  const sb = GitSandbox.create({ ...base, '.gitattributes': gitattributesLines('api', 'paths').join('\n') + '\n' });
  await sb.install({ driverPath: driver });
  return sb;
}
async function prepared(sb: GitSandbox, branch: string, fn: (f: Files) => Files): Promise<void> {
  const b = filesAtRev(sb, 'main');
  sb.branch(branch, 'main', [{ files: commitFiles(b, fn(b)) }]);
  const r = await prepareIn(sb, { target: 'main' });
  if (r.status !== 'prepared') throw new Error(`${branch}: ${r.status} ${r.findings.map((x) => x.rule)}`);
}

/** A tree with `n` extra endpoints that resolve through CoreSymbol (for stamp fan-out). */
function fanOut(n: number): Files {
  let f = wideFiles();
  for (let i = 0; i < n; i++) {
    f = put(f, `api/paths/v1/fan/f${i}/getApiV1FanF${i}.yaml`, { 'x-aspec-route': `GET /api/v1/fan/f${i}`, summary: `Fan ${i}`, tags: ['symbols'], responses: { '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/read.yaml' } } } } } });
  }
  return f;
}

describe('E-41 ordinary merges on entity trees', () => {
  it('TC-E41-01 two branches add different fields to one entity: the driver merges cleanly; check reports CC-003 until prepare runs', async () => {
    const sb = await sandbox(wideFiles());
    try {
      await prepared(sb, 'feature/LB-1-a', (f) => addField(f, 'alpha'));
      sb.checkout('main');
      await prepared(sb, 'feature/LB-2-b', (f) => addField(f, 'beta', 'btcusd'));
      sb.checkout('main');
      sb.git(['merge', '--no-edit', 'feature/LB-1-a']);
      sb.checkout('feature/LB-2-b');
      await sb.run({ op: 'merge', branch: 'main', noCommit: true });
      // entity, views and operations merge cleanly; examples.yaml is an opaque file kind, so records edited on both sides conflict as a whole
      expect(sb.unmerged()).toEqual([P.coreExamples]);
      const st = sb.mergeState();
      expect(Object.values(st?.conflicts ?? {}).map((c) => [c.rule, c.file])).toEqual([['MG-001', P.coreExamples]]);
      const derived = Object.values(st?.files ?? {}).flatMap((x) => x.events).filter((e) => (e.detail ?? '').startsWith('derived-stamp'));
      expect(derived.length).toBeGreaterThan(0);
      const ours = parse(sb.showStage(2, P.coreExamples)!), theirs = parse(sb.showStage(3, P.coreExamples)!);
      sb.write({ [P.coreExamples]: textFor(wideFiles(), P.coreExamples, { eurusd: { ...ours.eurusd, ...theirs.eurusd }, btcusd: { ...ours.btcusd, ...theirs.btcusd } }) });
      sb.git(['add', P.coreExamples]);
      sb.git(['commit', '-q', '--no-edit']);
      note(E, 'TC-E41-01: two branches adding different fields to CoreSymbol merge cleanly with the driver in the entity file, the views and every stamped operation (stamp clashes become MG-011 derived-stamp events), but model/<E>/examples.yaml is an Opaque file kind (src/merge/kind.ts), so records extended on both branches conflict as one MG-001 on the whole file. Proposal: give entity-examples files a map-of-records context keyed by record name (each record a map), so different records and different fields merge.');
      const v = parse(sb.read(P.core));
      expect(Object.keys(v.properties)).toEqual(expect.arrayContaining(['alpha', 'beta']));
      const c = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: 'main', head: 'HEAD', ticket: 'LB-2' }));
      expect(c.findings.filter((f) => f.rule === 'CC-003').map((f) => (f.actual as { element: string }).element)).toContain('entity:CoreSymbol');
      const r = await prepareIn(sb, { target: 'main' });
      expect(r.status).toBe('prepared');
      const c2 = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: 'main', head: 'HEAD', ticket: 'LB-2' }));
      expect(c2.findings.filter((f) => f.rule.startsWith('CC-'))).toEqual([]);
      expect(parse(sb.read(P.core))[DERIVED_STAMP_KEY]).toMatchObject({ revision: 2, changes: { '1': 'LB-1', '2': 'LB-2' } });
    } finally { sb.cleanup(); }
  }, 300_000);

  it('TC-E41-02 stamp clashes in 100 operation files under the driver: no conflict to resolve; the merge state says "run aspec prepare"', async () => {
    const sb = await sandbox(fanOut(100));
    try {
      await prepared(sb, 'feature/LB-1-a', (f) => addField(f, 'alpha'));
      sb.checkout('main');
      await prepared(sb, 'feature/LB-2-b', (f) => addField(f, 'beta', 'btcusd'));
      const t0 = performance.now();
      const m = await sb.run({ op: 'merge', branch: 'feature/LB-1-a', noCommit: true });
      const ms = performance.now() - t0;
      expect(sb.unmerged()).toEqual([P.coreExamples]); // see TC-E41-01: the opaque examples file, not a stamp
      const st = sb.mergeState()!;
      const files = Object.entries(st.files).filter(([, x]) => x.events.some((e) => (e.detail ?? '').startsWith('derived-stamp')));
      expect(files.length).toBeGreaterThanOrEqual(100);
      expect(Object.values(st.conflicts).map((c) => c.file)).toEqual([P.coreExamples]);
      expect(m.code).toBe(1);
      expect(files.every(([, x]) => x.events.some((e) => e.detail!.includes('run aspec prepare')))).toBe(true);
      measure(E, 'stampClashes', { files: files.length, mergeMs: Math.round(ms) });
    } finally { sb.cleanup(); }
  }, 600_000);

  it('TC-E41-03 the same field changed differently: one conflict with API context and the stable conflict ID scheme', async () => {
    const base = wideFiles();
    const a = edit(base, P.core, (v) => { v.properties.name.maxLength = 32; return v; });
    const b = edit(base, P.core, (v) => { v.properties.name.maxLength = 48; return v; });
    const r = mergeFile(base[P.core], a[P.core]!, b[P.core]!, 'entity', { file: P.core });
    expect(r.clean).toBe(false);
    expect(r.conflicts.map((c) => [c.rule, c.identityPath])).toEqual([[r.conflicts[0]!.rule, 'properties/name/maxLength']]);
    expect(r.conflicts[0]!.id).toBe(conflictId(r.conflicts[0]!.rule, P.core, 'properties/name/maxLength'));
    expect(r.conflicts[0]!.values).toEqual({ base: 64, current: 32, incoming: 48 });
    const rb = existsSync(join(REPO_ROOT, 'src/change/conflicts.ts')) ? readFileSync(join(REPO_ROOT, 'src/change/conflicts.ts'), 'utf8') : '';
    note(E, `TC-E41-03: the driver reports the clash on CoreSymbol.name.maxLength as one ${r.conflicts[0]!.rule} conflict with ID conflictId(rule, file, identityPath) = sha-based and stable; ${rb.includes('conflictId') ? 'track R\'s rebase conflicts (src/change/conflicts.ts) use the same conflictId' : 'aspec rebase (track R) must derive its conflict IDs with the same conflictId(rule, file, identityPath) so a person sees one ID per clash in both flows'}.`);
  });

  it('TC-E41-04 one branch deletes a view, the other starts using it: a real conflict', async () => {
    const base = put(wideFiles(), 'api/model/CoreSymbol/views/brief.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name'], properties: { baseAsset: false, quoteAsset: false } }] });
    const sb = await sandbox(base);
    try {
      const del = { ...base };
      delete del['api/model/CoreSymbol/views/brief.yaml'];
      sb.branch('feature/LB-1-del', 'main', [{ files: commitFiles(base, del) }]);
      const use = edit(base, P.get, (v) => { v.responses['200'].content['application/json'].schema.$ref = '../../../../model/CoreSymbol/views/brief.yaml'; return v; });
      sb.branch('feature/LB-2-use', 'main', [{ files: commitFiles(base, use) }]);
      sb.checkout('feature/LB-1-del');
      const m = await sb.run({ op: 'merge', branch: 'feature/LB-2-use' });
      // git merges the files textually; the conflict is semantic and the merged tree must not pass
      const merged = filesAtRev(sb, 'HEAD');
      const c = await runCheck(await treeOf(merged), { engine: 'none' });
      const rules = [...new Set(c.findings.filter((f) => f.level === 'E').map((f) => f.rule))];
      expect(rules).toContain('RF-002');
      measure(E, 'deleteVsUse', { gitExit: m.code, unmerged: sb.unmerged(), checkErrors: rules });
      note(E, `TC-E41-04: deleting a view on one branch and referencing it on the other merges textually (git exit ${m.code}); the merged tree fails check with ${rules.join(', ')}. With aspec prepare the second branch is refused (CC-011 does not see it: the view and the operation are different elements), so this conflict is caught only by validation of the merged result (prepare's step 7 on the train, or E-58 C4 in rebase).`);
    } finally { sb.cleanup(); }
  });

  it('TC-E41-05 the EMD 0.3 MG-013 (revision clash) is not needed: stamp clashes are an MG-011 auto event', () => {
    const base = wideFiles();
    const stamp = (f: Files, rev: number, t: string) => edit(f, P.core, (v) => ({ ...v, [DERIVED_STAMP_KEY]: { revision: rev, changes: { [String(rev)]: t } } }));
    const r = mergeFile(base[P.core], stamp(base, 1, 'LB-1')[P.core]!, stamp(base, 1, 'LB-2')[P.core]!, 'entity', { file: P.core });
    expect(r.clean).toBe(true);
    expect(r.events.map((e) => [e.rule, e.identityPath])).toEqual([['MG-011', DERIVED_STAMP_KEY]]);
    expect(r.conflicts).toEqual([]);
    const engineSrc = readFileSync(join(REPO_ROOT, 'src/merge/types.ts'), 'utf8');
    expect(engineSrc).toContain("'MG-013'"); // the v1.8 MG-013 keeps its meaning (linked nodes); no second MG-013
  });

  it('TC-E41-06 property: random non-overlapping edit pairs on entities and views merge cleanly to both edits applied', () => {
    let seed = 41;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const base = wideFiles();
    const fields = ['name', 'symbolGroup', 'baseAsset', 'quoteAsset', 'volumeDigits', 'priceDigits', 'scheduleId', 'updatedAt'];
    type Ed = { file: string; key: string; fn: (v: any) => void };
    const edits: Ed[] = [
      ...fields.map((x) => ({ file: P.core, key: `e:${x}`, fn: (v: any) => { v.properties[x].description = `d-${x}`; } })),
      ...[0, 1, 2, 3].map((i) => ({ file: P.core, key: `new:${i}`, fn: (v: any) => { v.properties[`added${i}`] = { type: 'integer', minimum: i }; } })),
      { file: P.coreCreate, key: 'c:name', fn: (v: any) => { v.allOf[1].properties.name = { maxLength: 40 }; } },
      { file: P.coreCreate, key: 'c:req', fn: (v: any) => { v.allOf[1].required.push('symbolGroup'); } },
      { file: P.coreSummary, key: 's:excl', fn: (v: any) => { delete v.allOf[1].properties.symbolGroup; } },
      { file: P.coreRead, key: 'r:req', fn: (v: any) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'symbolGroup'); } },
      { file: P.coreUpdate, key: 'u:vol', fn: (v: any) => { v.allOf[1].properties.volumeDigits = { maximum: 10 }; } },
    ];
    let runs = 0, clean = 0, equal = 0;
    const failures: string[] = [];
    for (let k = 0; k < 300; k++) {
      const a = edits[Math.floor(rnd() * edits.length)]!;
      const b = edits[Math.floor(rnd() * edits.length)]!;
      if (a.key === b.key || a.file !== b.file) continue;
      if ((a.key === 'c:name' || a.key === 'c:req') && (b.key === 'c:name' || b.key === 'c:req')) { /* same member, different keys: still non-overlapping */ }
      runs++;
      const vb = parse(base[a.file]!);
      const va = structuredClone(vb); a.fn(va);
      const vc = structuredClone(vb); b.fn(vc);
      const both = structuredClone(vb); a.fn(both); b.fn(both);
      const r = mergeFile(base[a.file], textFor(base, a.file, va), textFor(base, a.file, vc), a.file === P.core ? 'entity' : 'entity-view', { file: a.file });
      if (!r.clean) { failures.push(`${a.key}+${b.key}: ${r.conflicts.map((c) => c.identityPath)}`); continue; }
      clean++;
      if (canonicalJson(parse(r.text)) === canonicalJson(parse(textFor(base, a.file, both)))) equal++;
      else failures.push(`${a.key}+${b.key}: result differs`);
    }
    measure(E, 'propertyPairs', { runs, clean, equal, failures: failures.slice(0, 10) });
    expect(runs).toBeGreaterThan(100);
    expect(failures).toEqual([]);
  });

  it('TC-E41-07 driver latency on entity files: p95 under 300 ms', async () => {
    const base = fanOut(20);
    const sb = await sandbox(base);
    const log = join(tempDir('aspec-e41-t-'), 'timings.ndjson');
    try {
      sb.env.ASPEC_DRIVER_TIMINGS = log;
      for (let i = 0; i < 6; i++) {
        sb.checkout('main');
        const cur = filesAtRev(sb, 'main');
        sb.branch(`a${i}`, 'main', [{ files: commitFiles(cur, edit(edit(cur, P.core, (v) => { v.properties.name.description = `a${i}`; return v; }), P.coreRead, (v) => { v.allOf[1].required.push(`x${i}`); v.allOf[1].properties[`x${i}`] = { type: 'string' }; return v; })) }]);
        sb.branch(`b${i}`, 'main', [{ files: commitFiles(cur, edit(edit(cur, P.core, (v) => { v.properties.baseAsset.description = `b${i}`; return v; }), P.coreRead, (v) => { v.allOf[1].properties[`y${i}`] = { type: 'integer' }; return v; })) }]);
        sb.checkout(`a${i}`);
        expect((await sb.run({ op: 'merge', branch: `b${i}` })).code).toBe(0);
      }
      const rows = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { path: string; total: number });
      const totals = rows.map((r) => r.total).sort((x, y) => x - y);
      const p95 = totals[Math.min(totals.length - 1, Math.floor(totals.length * 0.95))]!;
      measure(E, 'driverLatency', { invocations: rows.length, p50: Math.round(totals[Math.floor(totals.length / 2)]!), p95: Math.round(p95), files: [...new Set(rows.map((r) => r.path))] });
      expect(rows.length).toBeGreaterThanOrEqual(12);
      expect(p95).toBeLessThan(300);
    } finally { sb.cleanup(); }
  }, 300_000);
});
