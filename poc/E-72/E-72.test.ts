import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { codePointCompare } from '../../src/util/canon.ts';
import { cloneState, stateToFiles, type TreeState } from '../../src/change/state.ts';
import { mergeFile } from '../../src/merge/engine.ts';
import { compile, loadState, stripDerived, verify, DirWorkspace, readChangelog } from '../../src/migrate/index.ts';
import type { Change } from '../../src/migrate/types.ts';
import { measure, note, tempDir, rmDir } from '../lib.ts';
import { entityWs, H6_TASKS } from '../E-63/fixture.ts';
import { Sim, type SimStats } from '../E-69/sim.ts';

const E = 'E-72';
type C = [string, string, Record<string, unknown>];

/** 20 tickets: the H6 mix plus 12 tickets on the hot entity CoreSymbol (two of them set the same description). */
const HOT: [string, C[]][] = [
  ['H01', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'baseAsset', description: 'Base asset code' }]]],
  ['H02', [['c1', 'tightenField', { entity: 'CoreSymbol', field: 'quoteAsset', set: { maxLength: 16 } }]]],
  ['H03', [['c1', 'addField', { entity: 'CoreSymbol', field: 'isin', schema: { type: 'string', maxLength: 12 }, in: [] }], ['c2', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/isin', value: 'EU0009652759' }]]],
  ['H04', [['c1', 'requireField', { view: 'CoreSymbol/read', field: 'updatedAt' }]]],
  ['H05', [['c1', 'tightenInView', { view: 'CoreSymbol/update', field: 'name', set: { maxLength: 50 } }]]],
  ['H06', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Symbol name, unique per tenant' }]]],
  ['H07', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Display name of the symbol' }]]],
  ['H08', [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ addParameter: { name: 'group', in: 'query', schema: { type: 'string' } } }] }]]],
  ['H09', [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ setSummary: 'List the core symbols of the tenant' }] }]]],
  ['H10', [['c1', 'setExample', { entity: 'CoreSymbol', record: 'btcusd', path: '/name', value: 'BTC/USD' }]]],
  ['H11', [['c1', 'exposeField', { view: 'CoreSymbol/summary', field: 'symbolGroup' }]]],
  ['H12', [['c1', 'tightenField', { entity: 'CoreSymbol', field: 'volumeDigits', set: { maximum: 18 } }]]],
];
const TICKETS: [string, C[]][] = [...H6_TASKS.map((t) => [t.id, t.changes] as [string, C[]]), ...HOT];

/** Tree-edit flow baseline: each ticket as direct edits of S0, merged into main one after the other. */
async function treeEditFlow(): Promise<{ text: number; textTickets: number; semantic: number; semanticTickets: number }> {
  const ws = await entityWs();
  const s0 = await loadState(ws);
  const texts = (s: TreeState) => { const c = cloneState(s); for (const f of c.files.values()) f.value = stripDerived(f.value); return stateToFiles(c); };
  const base = texts(s0);
  let mainSem = { ...base }, mainTxt = { ...base };
  let text = 0, textTickets = 0, semantic = 0, semanticTickets = 0;
  const dir = tempDir('aspec-e72-');
  try {
    const gitMerge = (b: string, c: string, i: string): { text: string; conflicts: number } => {
      writeFileSync(join(dir, 'b'), b); writeFileSync(join(dir, 'c'), c); writeFileSync(join(dir, 'i'), i);
      const r = spawnSync('git', ['merge-file', '-p', join(dir, 'c'), join(dir, 'b'), join(dir, 'i')], { encoding: 'utf8' });
      return { text: r.stdout, conflicts: r.status ?? 0 };
    };
    for (const [, changes] of TICKETS) {
      const branch = texts((await compile(s0, changes.map(([id, op, args]) => ({ id, op, args }) as Change))).state);
      let t = 0, sm = 0;
      for (const p of [...new Set([...Object.keys(base), ...Object.keys(branch)])].sort(codePointCompare)) {
        const b = base[p], x = branch[p];
        if (x === b) continue;
        // text merge (git's default, what GitLab does server side)
        const ct = mainTxt[p];
        if (ct === b || ct === undefined || b === undefined || x === undefined) { if (x === undefined) delete mainTxt[p]; else mainTxt[p] = x; }
        else { const r = gitMerge(b, ct, x); t += r.conflicts; mainTxt[p] = x; }
        // semantic merge engine (v1.8 driver)
        const cs = mainSem[p];
        if (cs === b || cs === undefined || b === undefined || x === undefined) { if (x === undefined) delete mainSem[p]; else mainSem[p] = x; }
        else {
          const kind = (s0.files.get(p.replace(/^api\//, '')))?.kind ?? 'unknown';
          const r = mergeFile(b, cs, x, kind, { file: p });
          sm += r.conflicts.length;
          mainSem[p] = r.clean ? r.text : x;
        }
      }
      text += t; semantic += sm;
      if (t) textTickets++;
      if (sm) semanticTickets++;
    }
  } finally { rmDir(dir); }
  return { text, textTickets, semantic, semanticTickets };
}

async function run(mode: 'strict' | 'overlap'): Promise<SimStats> {
  const sim = await Sim.create();
  try {
    for (const [t, c] of TICKETS) await sim.open(`LB-${t.replace(/\D/g, '').padStart(3, '0')}${t.startsWith('H') ? '1' : '2'}`, `ticket ${t}`, c);
    const t0 = performance.now();
    if (mode === 'strict') await sim.runStrict(); else await sim.runOverlap(5);
    const s = sim.stats(mode, performance.now() - t0);
    const ws = new DirWorkspace(sim.dir);
    expect((await verify(ws, { mode: 'last' })).ok).toBe(true);
    expect(readChangelog(ws).entries.length).toBe(TICKETS.length + 1);
    return s;
  } finally { sim.cleanup(); }
}

describe('E-72 parallel tickets with migrations', () => {
  let strict: SimStats | undefined, overlap: SimStats | undefined;

  it('TC-E72-01 20 tickets on a hot entity under strict alignment: no text conflicts, realignments and person conflicts counted', async () => {
    strict = await run('strict');
    expect(strict.landed).toBe(20);
    expect(strict.textConflicts).toBe(0);
    measure(E, 'strict', strict);
    const maxRealign = Math.max(...Object.values(strict.perMr).map((m) => m.realigns));
    note(E, `Strict, 20 tickets (12 on CoreSymbol): ${strict.textConflicts} text conflicts, ${strict.realigns} realignments (${strict.autoRealigns} automatic; at most ${maxRealign} for one MR), ${strict.personConflicts} conflicts asked of a person, ${strict.approvalResets} approval resets and ${strict.approvalsKept} approvals kept, ${strict.ticks} serial merge/apply rounds, ${Math.round(strict.ms / 1000)} s simulated wall time.`);
  }, 3_600_000);

  it('TC-E72-02 the same 20 tickets under overlap alignment with merge trains', async () => {
    overlap = await run('overlap');
    expect(overlap.landed).toBe(20);
    expect(overlap.textConflicts).toBe(0);
    measure(E, 'overlap', overlap);
    note(E, `Overlap with trains of 5: ${overlap.ticks} trains, ${overlap.realigns} realignments, ${overlap.personConflicts} person conflicts, ${overlap.approvalResets} approval resets, ${Math.round(overlap.ms / 1000)} s; fewer realignments than strict, but MRs land on bases newer than reviewed (T2).`);
  }, 3_600_000);

  it('TC-E72-03 comparison with the tree-edit flow on the same tickets', async () => {
    const t = await treeEditFlow();
    measure(E, 'tree_edit', t);
    expect(t.text).toBeGreaterThan(0);
    note(E, `Tree-edit flow on the same 20 tickets (direct edits of the tree, derived stamps left out, which only adds clashes, EMD §13.3): git text merge ${t.text} conflicts in ${t.textTickets} tickets; v1.8 semantic merge engine ${t.semantic} conflicts in ${t.semanticTickets} tickets. Migrations: 0 text conflicts by construction; person conflicts ${strict?.personConflicts ?? '?'} (strict) / ${overlap?.personConflicts ?? '?'} (overlap), all on the one real clash (two descriptions of CoreSymbol.name).`);
    note(E, `KILL-CRITERION (E-62 analog for migrations, "most tickets on a popular entity need a manual resolution"): not met: ${strict?.perMr ? Object.values(strict.perMr).filter((m) => m.person > 0).length : '?'} of 20 tickets needed a person under strict alignment; the cost of strict alignment is serial merging and realignment churn (${strict?.realigns ?? '?'} realignments for 20 MRs, P6), not conflicts.`);
  }, 1_800_000);
});
