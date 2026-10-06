import { describe, it, expect, afterAll } from 'vitest';
import { measure, note } from '../lib.ts';
import { simulate, generatedTickets, type SimResult, type Ticket } from './sim.ts';
import { benchCopyFixture, benchEntityFixture } from '../bench/fixture.ts';
import { TASKS } from '../bench/tasks.ts';
import { Editor } from '../bench/editor.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { stateFromTree, stateToFiles, type TreeState } from '../../src/change/state.ts';
import { stateAt } from '../../src/change/delta.ts';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { generateEntityTree } from '../../test/harness/entityTreeGen.ts';
import { initRepoFiles } from '../../src/vcs/install.ts';
import { isPlainObject } from '../../src/util/canon.ts';

const X = 'E-62';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const boxes: GitSandbox[] = [];
afterAll(() => { for (const b of boxes) b.cleanup(); });

/** The H6 bench tasks (T01-T07) as tickets on a tree (entity or copy edits). */
function benchTickets(manifest: string, side: 'entity' | 'copy', firstId = 200): Ticket[] {
  return TASKS.filter((t) => t.intent !== 'merge').map((t, i) => ({
    id: `LB-${firstId + i}`, title: `${t.id} ${t.title}`,
    edit: async (s: TreeState) => {
      const ed = new Editor(stateToFiles(s, manifest));
      if (side === 'entity') t.entity(ed); else t.copy(ed);
      return stateFromTree(await loadTree(new MemoryStore(ed.files)));
    },
  }));
}

function totals(r: SimResult) {
  const t = r.tickets;
  const cases: Record<string, number> = {};
  for (const s of t) for (const [k, v] of Object.entries(s.cases)) cases[k] = (cases[k] ?? 0) + v;
  return {
    tickets: t.length, landed: t.filter((s) => s.landed).length, failed: t.filter((s) => s.failure).map((s) => `${s.ticket}: ${s.failure}`),
    rebases: t.reduce((a, s) => a + s.rebases, 0), maxRebasesPerTicket: Math.max(0, ...t.map((s) => s.rebases)),
    ticketsWithManualConflicts: t.filter((s) => s.conflicts > 0 || s.redone > 0).length, manualConflicts: t.reduce((a, s) => a + s.conflicts, 0), redone: t.filter((s) => s.redone > 0).map((s) => s.ticket),
    versionedEndpoints: t.reduce((a, s) => a + s.versioned, 0), cases, wallMs: Math.round(r.ms),
  };
}

/** Revisions strictly increasing and gapless per element, every revision with its ticket, history = landing order. */
async function invariants(r: SimResult): Promise<string[]> {
  const sb = r.sandbox;
  const bad: string[] = [];
  const revOf = (s: TreeState) => {
    const m = new Map<string, { revision: number; changes: Record<string, string> }>();
    for (const [f, x] of s.files) {
      const b = isPlainObject(x.value) ? (x.value as Any)['x-aspec-rev'] : undefined;
      if (b && typeof b.revision === 'number') m.set(f, { revision: b.revision, changes: b.changes ?? {} });
    }
    return m;
  };
  let prev = revOf(await withEnv(sb.env, () => stateAt(sb.dir, sb.shas.get('base')!)));
  for (const l of r.landings) {
    const cur = revOf(await withEnv(sb.env, () => stateAt(sb.dir, l.commit)));
    for (const [f, b] of cur) {
      const p = prev.get(f)?.revision ?? 0;
      if (b.revision < p) bad.push(`${l.ticket} ${f}: revision decreased ${p} → ${b.revision}`);
      else if (b.revision > p + 1) bad.push(`${l.ticket} ${f}: gap ${p} → ${b.revision}`);
      else if (b.revision === p + 1 && b.changes[String(b.revision)] !== l.ticket) bad.push(`${l.ticket} ${f}: revision ${b.revision} recorded for ${b.changes[String(b.revision)]}`);
      for (let k = 1; k <= b.revision; k++) if (!b.changes[String(k)]) bad.push(`${l.ticket} ${f}: revision ${k} has no ticket`);
    }
    prev = cur;
  }
  return bad;
}

let defaultRun: SimResult | undefined;

describe('E-62 parallel tickets simulation', () => {
  it('TC-E62-01 20 tickets (H6 task mix) through prepare, a merge train and rebase', async () => {
    const fx = await benchEntityFixture();
    const tickets = [...benchTickets(fx.manifest, 'entity'), ...generatedTickets(fx.state, { count: 13, seed: 62, hotEntity: 'CoreSymbol', hot: 0.6 })];
    expect(tickets).toHaveLength(20);
    const r = await simulate({ base: fx.state, manifest: fx.manifest, tickets, seed: 62 });
    boxes.push(r.sandbox);
    defaultRun = r;
    const t = totals(r);
    measure(X, 'TC-E62-01 totals', t);
    measure(X, 'TC-E62-01 per ticket', r.tickets);
    expect(t.landed + t.failed.length).toBe(20);
    expect(t.landed).toBeGreaterThanOrEqual(18);
    note(X, `TC-E62-01: 20 tickets (the 7 H6 bench tasks plus 13 generated, 60% on the hot entity CoreSymbol) cut from one main and landed in random order: ${t.landed} landed, ${t.rebases} rebases (at most ${t.maxRebasesPerTicket} per ticket), ${t.ticketsWithManualConflicts} ticket(s) with manual conflicts (${t.manualConflicts} conflicts), automatic cases ${JSON.stringify(t.cases)}, ${t.versionedEndpoints} endpoints versioned, ${t.wallMs} ms wall time. The tickets run on the bench fixture (H6 tasks are written for it), not on H4.`);
    note(X, `TC-E62-01 finding: tickets that version the same endpoints concurrently (T01, T02 and T06 all create v2 of CoreSymbol endpoints) cannot be replayed from a delta that records the products of the version split (views/v2 files, v1 pins): the replay meets the first ticket's v2 (C3) and its own views/v2 files clash (C1), and versioning the replayed state again fails the proof. rebase.ts therefore has a re-derive mode: when the branch's last API change is a commit with the trailer \`Aspec-Version: auto\`, it replays the intended change (the commit before it) and runs \`version --auto\` on the result against the new target (A5), validating (C4) after the split; the result is kept as two commits so a later rebase can re-derive again. With it, all three versioning tickets rebased without a person (the second and third got v3/v4). EMD §13.5 should record \`version\` as "the intended model edit + version --auto", not as copy-of-endpoint plus edits.${t.redone.length ? ` ${t.redone.length} ticket(s) still had to be redone by the person: ${t.redone.join(', ')}.` : ''}`);
    note(X, `KILL-CRITERION (E-62): ${t.ticketsWithManualConflicts * 2 > t.tickets ? 'MET' : 'not met'} — ${t.ticketsWithManualConflicts} of ${t.tickets} tickets needed a manual conflict resolution; the rest landed with automatic rebases only.`);
  }, 1_800_000);

  it('TC-E62-02 the same with a hot entity used by 500 operations (H5)', async () => {
    const g = generateEntityTree({ seed: 62, hot: { operations: 500 }, operations: 560 });
    const files = { 'aspec.yaml': g.manifest, ...Object.fromEntries(g.files) };
    const base = stateFromTree(await loadTree(new MemoryStore(files)));
    const hot = g.stats.hotEntity!;
    const tickets = generatedTickets(base, { count: 20, seed: 63, hotEntity: hot, hot: 0.6 });
    const r = await simulate({ base, manifest: g.manifest, tickets, seed: 63 });
    boxes.push(r.sandbox);
    const t = totals(r);
    measure(X, 'TC-E62-02 totals (hot entity, 500 operations)', { ...t, hotEntity: hot, hotReach: g.stats.hotReach, operations: g.stats.operations });
    expect(t.landed).toBeGreaterThanOrEqual(18);
    note(X, `TC-E62-02: on a generated tree with ${g.stats.operations} operations (${g.stats.hotReach} reach the hot entity ${hot}), 20 tickets landed ${t.landed}, ${t.rebases} rebases, ${t.ticketsWithManualConflicts} with manual conflicts, ${t.wallMs} ms wall time.`);
  }, 3_600_000);

  it('TC-E62-03 stamp variant "stamp only entities" vs the default: rebases and manual conflicts', async () => {
    const fx = await benchEntityFixture();
    const tickets = [...benchTickets(fx.manifest, 'entity'), ...generatedTickets(fx.state, { count: 13, seed: 62, hotEntity: 'CoreSymbol', hot: 0.6 })];
    const own = await simulate({ base: fx.state, manifest: fx.manifest, tickets, seed: 62, config: { stampEndpoints: 'own-only' } });
    boxes.push(own.sandbox);
    const a = defaultRun ? totals(defaultRun) : undefined;
    const b = totals(own);
    measure(X, 'TC-E62-03 own-only stamping', b);
    if (a) measure(X, 'TC-E62-03 comparison', { resolvedStamping: { rebases: a.rebases, manual: a.manualConflicts, A1: a.cases.A1 ?? 0 }, ownOnlyStamping: { rebases: b.rebases, manual: b.manualConflicts, A1: b.cases.A1 ?? 0 } });
    note(X, `TC-E62-03 (EMD §13.10 item 3): stamping every endpoint whose resolved body changed: ${a?.rebases ?? '?'} rebases, ${a?.manualConflicts ?? '?'} manual conflicts, ${a?.cases.A1 ?? '?'} derived-value clashes (A1); stamping only entities and changed files: ${b.rebases} rebases, ${b.manualConflicts} manual conflicts, ${b.cases.A1 ?? 0} A1. The derived clashes never needed a person in either variant; the variant changes how many tickets the train sends back for a rebase.`);
  }, 1_800_000);

  it('TC-E62-04 invariants after all merges: revisions strictly increasing and gapless, every revision has its ticket, history = landing order', async () => {
    expect(defaultRun).toBeDefined();
    const bad = await invariants(defaultRun!);
    measure(X, 'TC-E62-04 violations', bad);
    expect(bad).toEqual([]);
  }, 600_000);

  it('TC-E62-05 the H6 tickets on the copy tree with the v1.8 merge flow, for E-53', async () => {
    const { buildMergeDriver } = await import('../../build.mjs');
    const driver: string = await buildMergeDriver();
    const cf = await benchCopyFixture();
    const ef = await benchEntityFixture();
    // copy tree: each ticket edits its copies on a branch; branches merge into main with the semantic driver
    const sb = GitSandbox.create(cf.files);
    boxes.push(sb);
    initRepoFiles(sb.dir, { root: 'api' });
    sb.git(['add', '-A']);
    sb.commit({ message: 'init' });
    await sb.install({ driverPath: driver });
    const copyTickets = benchTickets(cf.manifest, 'copy');
    const names: string[] = [];
    for (const t of copyTickets) {
      const next = await t.edit(cf.state);
      const a = stateToFiles(cf.state, cf.manifest), b = stateToFiles(next, cf.manifest);
      const files: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(b)) if (a[k] !== v) files[k] = v;
      for (const k of Object.keys(a)) if (!(k in b)) files[k] = null;
      const name = `feature/${t.id}-copy`;
      sb.branch(name, 'main', [{ files, message: `${t.id}: ${t.title}` }]);
      names.push(name);
    }
    sb.checkout('main');
    let x = 62;
    const rnd = () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 2 ** 32; };
    const order = [...names];
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
    let conflictedMerges = 0, conflictedFiles = 0, filesTouched = 0;
    for (const n of order) {
      filesTouched += sb.git(['diff', '--name-only', `${n}~1`, n]).stdout.trim().split('\n').filter(Boolean).length;
      const m = sb.git(['merge', '--no-edit', n], { allowFail: true });
      if (m.code !== 0) {
        conflictedMerges++;
        conflictedFiles += sb.unmerged().length;
        // the person takes the ticket's side
        for (const f of sb.unmerged()) sb.git(['checkout', '--theirs', '--', f], { allowFail: true });
        sb.git(['add', '-A']);
        sb.git(['commit', '-q', '--no-edit'], { allowFail: true });
      }
    }
    // the same 7 tickets on the entity tree with prepare/rebase
    const ent = await simulate({ base: ef.state, manifest: ef.manifest, tickets: benchTickets(ef.manifest, 'entity'), seed: 62 });
    boxes.push(ent.sandbox);
    const et = totals(ent);
    measure(X, 'TC-E62-05 copy tree, v1.8 merge flow', { tickets: order.length, conflictedMerges, conflictedFiles, filesTouched });
    measure(X, 'TC-E62-05 entity tree, prepare/rebase flow (same 7 tickets)', et);
    note(X, `TC-E62-05 (input to E-53): the 7 H6 tickets on the copy twin merged with the v1.8 semantic driver: ${conflictedMerges} of ${order.length} merges stopped (${conflictedFiles} conflicted files, ${filesTouched} files touched); on the entity tree with prepare and rebase: ${et.rebases} rebases, ${et.manualConflicts} manual conflicts, ${et.versionedEndpoints} endpoints versioned by the breaking tasks (T01, T02, T06).`);
  }, 1_800_000);
});
