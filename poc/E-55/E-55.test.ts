import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';
import { checkTarget } from '../../src/workflow/check.ts';
import { deltaDigest } from '../../src/workflow/prepare.ts';
import { trailersOf, treeAt } from '../../src/workflow/gitops.ts';
import { maskText, REV_KEY } from '../../src/workflow/rev.ts';
import { recoverTransactions } from '../../src/txn/journal.ts';
import { commitFiles, edit, filesAtRev, P, prepareIn, toFolders, valueOf, wideFiles, type Files } from '../E-54/wlib.ts';

const E = 'E-55';
type Sb = GitSandbox;
const withExample = (f: Files) => edit(f, P.coreExamples, (v) => { v.eurusd.description = 'Euro'; return v; });
const addDesc = (f: Files) => withExample(edit(f, P.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; return v; }));
const plainMerge = (sb: Sb, into: string, from: string, as: string) => {
  sb.git(['checkout', '-q', '-B', as, into]);
  const r = sb.git(['merge', '--no-edit', from], { allowFail: true });
  const conflicts = sb.unmerged();
  if (r.code !== 0) sb.git(['merge', '--abort'], { allowFail: true });
  return { clean: r.code === 0, conflicts };
};
/** land a ticket on main the way the workflow does: branch, edit, prepare, merge */
async function land(sb: Sb, ticket: string, fn: (f: Files) => Files): Promise<void> {
  sb.checkout('main');
  const cur = filesAtRev(sb, 'main');
  sb.branch(`feature/${ticket}-x`, 'main', [{ files: commitFiles(cur, fn(cur)), message: `${ticket}: edit` }]);
  const r = await prepareIn(sb, { target: 'main' });
  if (r.status !== 'prepared') throw new Error(`landing ${ticket}: ${r.status} ${r.findings.map((x) => x.rule).join(',')}`);
  sb.checkout('main');
  sb.git(['merge', '--no-edit', `feature/${ticket}-x`]);
}

describe('E-55 prepare: the conflict-free merge guarantee', () => {
  it('TC-E55-01 target unchanged since branching: prepare succeeds, plain merge clean, merged tree passes check --strict', async () => {
    const base = wideFiles();
    const sb = GitSandbox.create(base);
    try {
      sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, addDesc(base)) }]);
      const T = sb.head('main');
      const r = await prepareIn(sb, { target: 'main' });
      expect(r.status).toBe('prepared');
      const m = plainMerge(sb, 'main', 'feature/LB-123-desc', 'merged');
      expect(m).toEqual({ clean: true, conflicts: [] });
      const c = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: T, head: 'merged', ticket: 'LB-123', check: { engine: 'none', strict: true } }));
      expect(c.findings.map((f) => `${f.rule} ${f.location.file}`)).toEqual([]);
      expect(c.passed).toBe(true);
    } finally { sb.cleanup(); }
  });

  it('TC-E55-02 target moved on unrelated entities and endpoints: prepare succeeds against the new tip, plain merge clean', async () => {
    const base = wideFiles();
    const sb = GitSandbox.create(base);
    try {
      sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, addDesc(base)) }]);
      await land(sb, 'LB-77', (f) => edit(edit(f, P.lp, (v) => { v.properties.name.description = 'LP display name'; return v; }), P.schedules, (v) => { v.summary = 'List trading schedules'; return v; }));
      const out: Record<string, unknown> = {};
      for (const strategy of ['merge-parent', 'single-parent'] as const) {
        sb.git(['checkout', '-q', '-B', `try-${strategy}`, 'feature/LB-123-desc']);
        const r = await prepareIn(sb, { target: 'main', branch: 'feature/LB-123-desc', strategy });
        expect(r.status).toBe('prepared');
        const m = plainMerge(sb, 'main', `try-${strategy}`, `merged-${strategy}`);
        out[strategy] = m;
        expect(m.clean).toBe(true);
      }
      measure(E, 'tc02', out);
    } finally { sb.cleanup(); }
  });

  it('TC-E55-03 target moved on an element the branch also changed: prepare stops with CC-011 and the clashing elements', async () => {
    const base = wideFiles();
    const sb = GitSandbox.create(base);
    try {
      sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, addDesc(base)) }]);
      await land(sb, 'LB-90', (f) => edit(f, P.core, (v) => { v.properties.name.description = 'Unique name'; return v; }));
      sb.checkout('feature/LB-123-desc');
      const before = sb.head();
      const r = await prepareIn(sb, { target: 'main' });
      expect(r.status).toBe('refused');
      expect(r.findings.map((f) => [f.rule, f.actual])).toEqual([['CC-011', { element: 'entity:CoreSymbol' }]]);
      expect(r.findings[0]!.remediation.command).toBe('aspec rebase --onto main');
      expect(sb.head()).toBe(before);
      expect(sb.status()).toBe('');
    } finally { sb.cleanup(); }
  });

  it('TC-E55-04 target moved only in a derived value the branch also touched: re-stamped from the new tip, plain merge clean', async () => {
    const base = wideFiles();
    const sb = GitSandbox.create(base);
    try {
      // LB-123 changes CoreSymbol; LB-90 changes Schedule's summary view, which the CoreSymbol read view embeds: both stamp GET /api/v1/core/symbols/{symbol_id}
      sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, addDesc(base)) }]);
      await land(sb, 'LB-90', (f) => edit(f, P.schedule, (v) => { v.properties.name.description = 'Schedule name'; return v; }));
      const tip = valueOf({ x: sb.read(P.get) }, 'x')[REV_KEY];
      expect(tip).toMatchObject({ revision: 1, changes: { '1': 'LB-90' }, uses: { Schedule: 1 } });
      const out: Record<string, unknown> = {};
      for (const strategy of ['merge-parent', 'single-parent'] as const) {
        sb.git(['checkout', '-q', '-B', `try-${strategy}`, 'feature/LB-123-desc']);
        const r = await prepareIn(sb, { target: 'main', branch: 'feature/LB-123-desc', strategy });
        expect(r.status).toBe('prepared');
        expect(valueOf({ x: sb.read(P.get) }, 'x')[REV_KEY]).toEqual({ revision: 2, changes: { '1': 'LB-90', '2': 'LB-123' }, uses: { CoreSymbol: 1, Schedule: 1 } });
        const m = plainMerge(sb, 'main', `try-${strategy}`, `merged-${strategy}`);
        out[strategy] = m;
      }
      measure(E, 'tc04', out);
      expect((out['merge-parent'] as { clean: boolean }).clean).toBe(true);
      const sp = out['single-parent'] as { clean: boolean; conflicts: string[] };
      note(E, `KILL-CRITERION (EMD literal, single-parent prepare commit): met — after the target restamped an endpoint through another entity (derived-value clash), the plain text merge of a branch prepared with one commit on HEAD ${sp.clean ? 'was clean' : `conflicts in ${sp.conflicts.length} file(s) (${sp.conflicts.join(', ')})`}: both sides rewrite the same x-aspec-rev lines. Not met with the merge-parent strategy implemented here: prepare records the target tip as a second parent whenever the target moved, so the merge base of the prepared branch and T is T and the plain (server-side) merge is a fast-forward or trivially clean. EMD §13.2 step 8 must say that the prepare commit is a merge of T (or that prepare rebases), otherwise derived-value clashes (§13.3 last paragraph) break the sunny-day promise.`);
    } finally { sb.cleanup(); }
  });

  it('TC-E55-05 masked mergeability check vs real merge on 200 generated branch/target pairs: no false "clean"', async () => {
    const N = Number(process.env.E55_PAIRS ?? 200);
    const SINGLE = Math.min(N, Number(process.env.E55_SINGLE ?? 40));
    let seed = 55;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
    const word = () => pick(['alpha', 'beta', 'gamma', 'delta']);
    // non-breaking edits (descriptions, summaries, optional fields): the breaking gate never interferes
    const pool: { el: string; fn: (f: Files) => Files }[] = [
      { el: 'entity:CoreSymbol', fn: (f) => edit(f, P.core, (v) => { v.properties.name.description = `name ${word()}`; return v; }) },
      { el: 'entity:CoreSymbol', fn: (f) => edit(f, P.core, (v) => { v.properties.baseAsset.description = `base ${word()}`; return v; }) },
      { el: 'entity:Schedule', fn: (f) => edit(f, P.schedule, (v) => { v.properties.name.description = `schedule ${word()}`; return v; }) },
      { el: 'entity:Lp', fn: (f) => edit(f, P.lp, (v) => { v.properties.enabled.description = `enabled ${word()}`; return v; }) },
      { el: 'entity:LpSymbol', fn: (f) => edit(f, P.lpSymbol, (v) => { v.properties.markup.description = `markup ${word()}`; return v; }) },
      { el: 'shared:shared/errors/CpError.yaml', fn: (f) => edit(f, P.error, (v) => { v.properties.message.description = `message ${word()}`; return v; }) },
      { el: 'operation:getApiV1CoreSymbols', fn: (f) => edit(f, P.list, (v) => { v.summary = `List ${word()}`; return v; }) },
      { el: 'operation:postApiV1CoreSymbols', fn: (f) => edit(f, P.post, (v) => { v.summary = `Create ${word()}`; return v; }) },
      { el: 'operation:getApiV1Schedules', fn: (f) => edit(f, P.schedules, (v) => { v.summary = `Schedules ${word()}`; return v; }) },
      { el: 'operation:getApiV1Lps', fn: (f) => edit(f, P.lps, (v) => { v.summary = `LPs ${word()}`; return v; }) },
      { el: 'other:envelope', fn: (f) => edit(f, 'api/paths/v1/core/symbols/_schemas/CoreSymbolList.yaml', (v) => { v.properties.totalCount.description = `total ${word()}`; return v; }) },
    ];
    const base = entityTreeFiles();
    const sb = GitSandbox.create(base);
    const stats = { pairs: 0, predictedClean: 0, predictedClash: 0, falseClean: 0, wrongResult: 0, gate: 0, conservative: 0, singleParent: { pairs: 0, textConflicts: 0 } };
    const masked = (t: string | undefined) => (t === undefined ? undefined : maskText(t, [REV_KEY]));
    try {
      const targets: string[] = [];
      for (let j = 0; j < Math.ceil(N / 10); j++) {
        const edits = [pick(pool), pick(pool)];
        let f = base;
        for (const e of edits) f = e.fn(f);
        sb.branch(`t${j}`, 'main', [{ files: commitFiles(base, f), message: `target ${j}` }]);
        targets.push(`t${j}`);
      }
      for (let i = 0; i < N; i++) {
        const t = targets[i % targets.length]!;
        const edits = rnd() < 0.5 ? [pick(pool)] : [pick(pool), pick(pool)];
        let f = base;
        for (const e of edits) f = e.fn(f);
        const br = `feature/LB-${1000 + i}-p`;
        sb.branch(br, 'main', [{ files: commitFiles(base, f), message: `pair ${i}` }]);
        const H = sb.head();
        stats.pairs++;
        const r = await prepareIn(sb, { target: t, validate: false });
        if (r.status === 'refused' && r.findings.some((x) => x.rule === 'CC-006')) { stats.gate++; continue; }
        const predicted = r.mergeability!.clean;
        if (!predicted) {
          stats.predictedClash++;
          const raw = plainMerge(sb, t, H, `raw${i}`);
          if (raw.clean) stats.conservative++;
          continue;
        }
        stats.predictedClean++;
        const m = plainMerge(sb, t, br, `m${i}`);
        if (!m.clean) { stats.falseClean++; continue; }
        // the merged result is the three-way expectation of the API content (stamps masked)
        const B = filesAtRev(sb, 'main'), T = filesAtRev(sb, t), Hf = filesAtRev(sb, H), M = filesAtRev(sb, `m${i}`);
        for (const p of new Set([...Object.keys(B), ...Object.keys(T), ...Object.keys(Hf), ...Object.keys(M)])) {
          if (!p.startsWith('api/')) continue;
          const [b, tt, h, mm] = [masked(B[p]), masked(T[p]), masked(Hf[p]), masked(M[p])];
          const want = h === b ? tt : h;
          if (mm !== want) { stats.wrongResult++; break; }
        }
        if (i < SINGLE) {
          stats.singleParent.pairs++;
          sb.git(['checkout', '-q', '-B', `s${i}`, H]);
          const rs = await prepareIn(sb, { target: t, validate: false, strategy: 'single-parent', branch: br });
          if (rs.status === 'prepared') { const ms = plainMerge(sb, t, `s${i}`, `ms${i}`); if (!ms.clean) stats.singleParent.textConflicts++; }
        }
      }
    } finally { sb.cleanup(); }
    measure(E, 'mergeabilityPairs', stats);
    note(E, `KILL-CRITERION (prepare guarantee, merge-parent strategy): ${stats.falseClean === 0 && stats.wrongResult === 0 ? 'not met' : 'MET'} — ${stats.pairs} generated pairs: ${stats.predictedClean} predicted clean, all merged with git's plain text merge without conflicts (${stats.falseClean} false "clean") and with the expected API content (${stats.wrongResult} wrong results); ${stats.predictedClash} refused with CC-011, of which ${stats.conservative} would have merged textually (element-level refusal is conservative by design, EMD §13.2 step 2). Single-parent variant on ${stats.singleParent.pairs} pairs: ${stats.singleParent.textConflicts} text conflicts.`);
    expect(stats.falseClean).toBe(0);
    expect(stats.wrongResult).toBe(0);
    expect(stats.predictedClean + stats.predictedClash + stats.gate).toBe(stats.pairs);
  }, 3_600_000);

  it('TC-E55-06 two MRs prepared on the same tip, both changing CoreSymbol; the train lands the first: the second never lands with a duplicate revision', async () => {
    const base = wideFiles();
    const sb = GitSandbox.create(base);
    try {
      sb.branch('feature/LB-1-a', 'main', [{ files: commitFiles(base, withExample(edit(base, P.core, (v) => { v.properties.description = { type: 'string' }; return v; }))) }]);
      sb.branch('feature/LB-2-b', 'main', [{ files: commitFiles(base, edit(base, P.core, (v) => { v.properties.quoteAsset.description = 'Quote asset code'; return v; })) }]);
      for (const b of ['feature/LB-1-a', 'feature/LB-2-b']) { sb.checkout(b); expect((await prepareIn(sb, { target: 'main' })).status).toBe('prepared'); }
      const T0 = sb.head('main');
      // train: MR 1 lands
      sb.checkout('main');
      sb.git(['merge', '--no-edit', 'feature/LB-1-a']);
      const T1 = sb.head('main');
      // train pipeline of MR 2 on the merged result main + MR 2
      const m = plainMerge(sb, 'main', 'feature/LB-2-b', 'train-2');
      let rules: string[] = [];
      if (m.clean) {
        const c = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: T1, head: 'train-2', ticket: 'LB-2' }));
        rules = [...new Set(c.findings.map((f) => f.rule))].sort();
      }
      // the MR branch itself against the new tip
      sb.checkout('feature/LB-2-b');
      const c2 = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: 'main', head: 'feature/LB-2-b', ticket: 'LB-2' }));
      const branchRules = [...new Set(c2.findings.map((f) => f.rule))].sort();
      expect(branchRules).toEqual(expect.arrayContaining(['CC-003', 'CC-011']));
      const again = await prepareIn(sb, { target: 'main' });
      expect(again.status).toBe('refused');
      expect(again.findings.map((f) => f.rule)).toEqual(['CC-011']);
      measure(E, 'tc06', { T0, trainMergeClean: m.clean, trainConflicts: m.conflicts, trainCheckRules: rules, branchCheckRules: branchRules, reprepare: again.status });
      // never a duplicate revision on main: either the train merge conflicts on the stamp lines, or CC-003/CC-011 fail it
      expect(m.clean ? rules.some((r) => r === 'CC-003' || r === 'CC-011') : m.conflicts.length > 0).toBe(true);
      note(E, `TC-E55-06: the train pipeline of the second MR on CoreSymbol ${m.clean ? `merged textually and failed with ${rules.join(', ')}` : `could not even build the merged result (text conflict in ${m.conflicts.join(', ')}: both stamped revision 1)`}; on the branch, check --target reports ${branchRules.join(', ')} and prepare refuses with CC-011 (rebase needed, track R).`);
    } finally { sb.cleanup(); }
  });

  it('TC-E55-07 crash during prepare at every transaction boundary: tree unchanged or fully prepared', async () => {
    const base = wideFiles();
    const BOUNDARIES = ['txn-prepared', 'txn-backup', 'txn-applying', 'txn-op-0-written', 'txn-op-0', 'txn-op-1-written', 'txn-op-1', 'txn-op-5', 'txn-committed', 'txn-cleaned'];
    const digest = (sb: Sb) => { const h = createHash('sha256'); for (const p of sb.git(['ls-files', '-co', '--exclude-standard']).stdout.split('\n').filter((x) => x.startsWith('api/')).sort()) { h.update(p); h.update(sb.exists(p) ? sb.read(p) : '<deleted>'); } return h.digest('hex'); };
    // the uninterrupted result
    const ref = GitSandbox.create(base);
    let after: string;
    try {
      ref.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, addDesc(base)) }]);
      expect((await prepareIn(ref, { target: 'main' })).status).toBe('prepared');
      after = digest(ref);
    } finally { ref.cleanup(); }
    const stats: Record<string, string> = {};
    for (const b of BOUNDARIES) {
      const sb = GitSandbox.create(base);
      try {
        sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, addDesc(base)) }]);
        const before = digest(sb);
        const head = sb.head();
        const k = await runChild(sb, b);
        expect(k.paused, b).toBe(b);
        recoverTransactions(sb.dir);
        const d = digest(sb);
        stats[b] = d === before ? 'unchanged' : d === after ? 'prepared' : 'MIXED';
        expect(stats[b], b).not.toBe('MIXED');
        expect(sb.head()).toBe(head); // the commit happens after the transaction
        // the next prepare completes the job (an already prepared working tree is accepted and committed)
        const r = await prepareIn(sb, { target: 'main' });
        expect(r.status, b).toBe('prepared');
        expect(digest(sb), b).toBe(after);
        expect(sb.status(), b).toBe('');
      } finally { sb.cleanup(); }
    }
    measure(E, 'crashBoundaries', stats);
  }, 600_000);

  it('TC-E55-08 prepare --no-commit writes the working tree only; commit trailers are correct', async () => {
    const base = wideFiles();
    const sb = GitSandbox.create(base);
    try {
      const head = addDesc(base);
      sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, head) }]);
      const H = sb.head();
      const r = await prepareIn(sb, { target: 'main', noCommit: true });
      expect(r.status).toBe('prepared');
      expect(r.commit).toBeUndefined();
      expect(sb.head()).toBe(H);
      expect(sb.status().split('\n').filter(Boolean).length).toBe(r.written.length);
      sb.git(['checkout', '-q', '--', '.']);
      const r2 = await prepareIn(sb, { target: 'main' });
      expect(r2.status).toBe('prepared');
      const tr = await withEnv(sb.env, () => trailersOf(sb.dir, 'HEAD'));
      const T = sb.head('main');
      const bt = await withEnv(sb.env, () => treeAt(sb.dir, T)), ht = await withEnv(sb.env, () => treeAt(sb.dir, H));
      try {
        expect(tr).toEqual({ 'Aspec-Ticket': 'LB-123', 'Aspec-Target': T, 'Aspec-Delta': deltaDigest(bt.tree, ht.tree) });
      } finally { bt.store.close(); ht.store.close(); }
      expect(sb.git(['log', '-1', '--format=%s']).stdout.trim()).toBe('LB-123: prepare');
    } finally { sb.cleanup(); }
  });

  it('TC-E55-09 prepare behaves the same in the folders and paths layouts (and with the paths root index)', async () => {
    const variants: Record<string, Files> = {
      paths: wideFiles(),
      'paths+rootIndex': (() => { const f = wideFiles(); return { ...f, 'aspec.yaml': f['aspec.yaml']!.replace('rootIndex: false', 'rootIndex: true') }; })(),
      folders: toFolders(wideFiles()),
    };
    const results: Record<string, { status: string; stamped: string[]; mergeClean: boolean }> = {};
    for (const [name, files] of Object.entries(variants)) {
      const sb = GitSandbox.create(files);
      try {
        const core = Object.keys(files).find((p) => p.endsWith('model/CoreSymbol/CoreSymbol.yaml'))!;
        const ex = Object.keys(files).find((p) => p.endsWith('model/CoreSymbol/examples.yaml'))!;
        let head = edit(files, core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; return v; });
        head = edit(head, ex, (v) => { v.eurusd.description = 'Euro'; return v; });
        sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(files, head) }]);
        await land(sb, 'LB-77', (f) => { const lp = Object.keys(f).find((p) => p.endsWith('model/Lp/Lp.yaml'))!; return edit(f, lp, (v) => { v.properties.name.description = 'LP'; return v; }); });
        sb.checkout('feature/LB-123-desc');
        const r = await prepareIn(sb, { target: 'main' });
        const m = plainMerge(sb, 'main', 'feature/LB-123-desc', 'merged');
        results[name] = { status: r.status, stamped: r.stamped.map((s) => `${s.element}@${s.revision}`), mergeClean: m.clean };
      } finally { sb.cleanup(); }
    }
    measure(E, 'layouts', results);
    expect(results.paths!.status).toBe('prepared');
    expect(results.folders).toEqual(results.paths);
    expect(results['paths+rootIndex']).toEqual(results.paths);
  }, 300_000);
});

function runChild(sb: GitSandbox, killAt: string): Promise<{ code: number | null; paused?: string; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', join(REPO_ROOT, 'poc/E-55/prepareChild.ts'), sb.dir, 'main'], { cwd: REPO_ROOT, env: { ...sb.env, ASPEC_PAUSE_AT: killAt }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let paused: string | undefined;
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; const m = /ASPEC_PAUSED (\S+)/.exec(stderr); if (m && !paused) { paused = m[1]; child.kill('SIGKILL'); } });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, ...(paused ? { paused } : {}) }); });
  });
}
