/**
 * H6 bench, change-workflow task TC-E45-09 (EMD §13.2, §13.4): a ticket with a breaking change, run end to end on the
 * entity tree through `version --auto` (track R, `src/entity/version.ts`) and `prepare` (track W,
 * `src/workflow/prepare.ts`) as a scripted reference. Ticket LB-201: symbol names become required in updates (a request
 * tightening, breaking for existing clients), so the PUT endpoint gets a v2 copy and v1 keeps resolving as before.
 */
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { cloneState, stateToFiles, type TreeState } from '../../src/change/state.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { FsStore } from '../../src/store/store.ts';
import { resolvedEndpoints } from '../../src/entity/resolve.ts';
import { benchEntityFixture } from './fixture.ts';
import { bodySchema, EP } from './tasks.ts';

export interface WorkflowRun {
  breaking: string[];
  versioned: { from: string; to: string }[];
  v1Unchanged: boolean;
  v2Requires: boolean;
  prepareStatus: string;
  stamped: number;
  prepareFindings: string[];
  commands: string[];
  ms: number;
}

export async function breakingTicketRun(): Promise<{ run: WorkflowRun; sandbox: GitSandbox }> {
  const fx = await benchEntityFixture();
  const version = await import('../../src/entity/version.ts');
  const { prepare } = await import('../../src/workflow/prepare.ts');
  const s = GitSandbox.create(fx.files);
  const t0 = performance.now();
  s.git(['checkout', '-q', '-b', 'LB-201-name-required-in-updates']);
  // the edit the ticket asks for: the update view requires name
  const head: TreeState = cloneState(fx.state);
  const upd = head.files.get('model/CoreSymbol/views/update.yaml')!.value as { allOf: Record<string, unknown>[] };
  upd.allOf[1] = { ...upd.allOf[1], required: ['name'] };
  // aspec version --auto: version every endpoint that became breaking against main
  const v = await version.versionAuto(fx.state, head);
  const files = stateToFiles(v.state, fx.manifest);
  const writes: Record<string, string | null> = { ...files };
  for (const p of Object.keys(fx.files)) if (!(p in files)) writes[p] = null;
  s.commit({ message: 'LB-201: names required in updates (v2)', files: writes });
  // aspec prepare against main
  const p = await withEnv(s.env, () => prepare({ cwd: s.dir, target: 'main' }));
  const after = await loadTree(new FsStore(s.dir));
  const before = await resolvedEndpoints(fx.tree);
  const now = await resolvedEndpoints(after);
  const strip = (x: unknown) => JSON.stringify(x, (k, val) => (k === 'x-aspec-rev' || k === 'deprecated' || k === 'x-aspec-superseded-by' ? undefined : val));
  const v1Unchanged = strip(before.get(EP.update)?.value) === strip(now.get(EP.update)?.value);
  const v2Key = [...now.keys()].find((k) => k.startsWith('PUT /api/v2/core/symbols/'));
  const v2Required = (bodySchema(v2Key ? now.get(v2Key) : undefined, 'request')?.required as string[] | undefined) ?? [];
  return {
    sandbox: s,
    run: {
      breaking: v.breaking.map((b) => b.key), versioned: v.endpoints.map((e) => ({ from: e.from, to: e.to })),
      v1Unchanged, v2Requires: v2Required.includes('name'), prepareStatus: p.status, stamped: p.stamped.length,
      prepareFindings: p.findings.map((f) => `${f.rule}:${f.level}`), commands: ['edit model/CoreSymbol/views/update.yaml', 'aspec version --auto', 'git commit', 'aspec prepare --target main'], ms: Math.round(performance.now() - t0),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// rebase of tree edits (EMD §13.6; track R `src/change/rebase.ts`): TC-E45-10 to -12, E-73 TC-13

export type Decide = (c: { id: string; case: string; element: string; file?: string; path?: string; values: { base?: unknown; target?: unknown; branch?: unknown }; options: string[] }) => { take: 'target' | 'branch' | 'existing' } | { version: true } | { label: string } | undefined;

export interface RebaseRun {
  status: string;
  conflicts: { id: string; case: string; element: string; path?: string }[];
  decisions: { id: string; decision: string }[];
  labelled: string[];
  finalStatus: string;
  commands: number;
  ms: number;
}

/**
 * A ticket branch and a moved target on the bench entity tree: `branchFiles` and `mainFiles` are full repository file
 * maps (each one change on top of the fixture). Runs `aspec rebase --onto main`, decides conflicts with `decide`
 * (`--take`, or a label such as `needs-decision`), and `--continue` when everything is decided.
 */
export async function treeRebase(branch: string, branchFiles: Record<string, string>, mainFiles: Record<string, string>, decide: Decide): Promise<{ run: RebaseRun; sandbox: GitSandbox }> {
  const fx = await benchEntityFixture();
  const r = await import('../../src/change/rebase.ts');
  const s = GitSandbox.create(fx.files);
  const diffOf = (files: Record<string, string>) => { const w: Record<string, string | null> = {}; for (const [p, t] of Object.entries(files)) if (fx.files[p] !== t) w[p] = t; for (const p of Object.keys(fx.files)) if (!(p in files)) w[p] = null; return w; };
  s.branch(branch, 'main', [{ message: `${branch}: ticket change`, files: diffOf(branchFiles) }]);
  s.checkout('main');
  s.commit({ message: 'main moved', files: diffOf(mainFiles) });
  s.checkout(branch);
  const t0 = performance.now();
  let commands = 1;
  const first = await withEnv(s.env, () => r.rebase(s.dir, { onto: 'main', by: 'bench' }));
  const decisions: RebaseRun['decisions'] = [];
  const labelled: string[] = [];
  let final = first;
  const seen: typeof first.conflicts = [...first.conflicts];
  // decide what is open, continue, and decide again when the continued replay finds more (for example C5 after a C1)
  for (let round = 0; round < 4 && final.status === 'conflicts'; round++) {
    commands++; // rebase status
    let allDecided = true;
    for (const c of final.conflicts.filter((x) => x.state === 'open' && !decisions.some((d) => d.id === x.id))) {
      if (!seen.some((x) => x.id === c.id)) seen.push(c);
      const d = decide(c);
      if (!d) { allDecided = false; continue; }
      if ('label' in d) { if (!labelled.includes(c.id)) { await withEnv(s.env, () => r.rebaseLabel(s.dir, c.id, d.label)); labelled.push(c.id); commands++; } allDecided = false; continue; }
      const res = await withEnv(s.env, () => r.rebaseResolve(s.dir, c.id, d, 'bench'));
      commands++;
      if (!res.ok) throw new Error(`rebase resolve ${c.id} ${JSON.stringify(d)}: ${res.reason} ${JSON.stringify(res.problems ?? [])}`);
      decisions.push({ id: c.id, decision: 'take' in d ? d.take : 'version' });
    }
    if (!allDecided) break;
    final = await withEnv(s.env, () => r.rebaseContinue(s.dir, { by: 'bench' }));
    commands++;
  }
  return {
    sandbox: s,
    run: {
      status: first.status, conflicts: seen.map((c) => ({ id: c.id, case: c.case, element: c.element, ...(c.path ? { path: c.path } : {}) })),
      decisions, labelled, finalStatus: final.status, commands, ms: Math.round(performance.now() - t0),
    },
  };
}
