/**
 * The whole scenario of test/e2e/SCENARIO.md in one workspace: S0 (`runBaseline`), S1 (`writeTicket` for T1–T5, each
 * from the S0 commit before any merge), S2 (`runQueue` with one rebase strategy) and S3 (the release reports on the
 * maintainer clone, `--verify-history`, and a stale branch merged with plain git). Every step asserts its exit code as
 * it runs; the tests assert on what is recorded here.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vite-plus/test';
import { runBaseline, type Baseline } from './baseline.ts';
import { replaceOnce } from './edit.ts';
import type { GitRepo } from './git.ts';
import { describeRun } from './process.ts';
import { runQueue, type Queue, type Strategy } from './queue.ts';
import { TICKETS, writeTicket, type Ticket } from './tickets.ts';
import { createWorkspace, type AspecRun, type Workspace } from './workspace.ts';
import type { Locale } from './env.ts';

export interface Release {
  /** `migrations.yaml` on master */
  readonly inventory: string;
  readonly verifyHistory: AspecRun;
  readonly diff: AspecRun;
  /** `changelog --from v1.0.0` by ticket, endpoint and model */
  readonly changelog: { readonly ticket: AspecRun; readonly endpoint: AspecRun; readonly model: AspecRun };
  /** Report texts by report name (`s3/release.md`, …), as written */
  readonly texts: ReadonlyMap<string, string>;
}

export interface StaleMerge {
  readonly apply: AspecRun;
  /** Exit code of the plain `git merge --no-ff` of the stale branch */
  readonly merge: number;
  readonly check: AspecRun;
}

export interface Scenario {
  readonly ws: Workspace;
  readonly s0: Baseline;
  readonly tickets: readonly Ticket[];
  readonly queue: Queue;
  readonly release: Release;
  readonly stale: StaleMerge;
}

function expectExit(run: AspecRun, code: number): AspecRun {
  expect(run.exitCode, describeRun(run)).toBe(code);
  return run;
}

const RELEASE_REPORTS = [
  's3/release.md',
  's3/release.json',
  's3/changelog-ticket.md',
  's3/changelog-endpoint.md',
  's3/changelog-model.md',
] as const;

/** S3 on the maintainer clone after the queue. */
async function release(ws: Workspace, repo: GitRepo): Promise<Release> {
  const run = async (args: readonly string[], reports: Record<string, string>, code = 0): Promise<AspecRun> =>
    expectExit(await ws.aspec(args, { in: repo, reports }), code);
  const verifyHistory = await run(['check', '--verify-history'], { json: 's3/verify-history.json' });
  const diff = await run(['diff', '--base', 'v1.0.0'], { md: 's3/release.md', json: 's3/release.json' });
  const by = async (view: string): Promise<AspecRun> =>
    run(['changelog', '--from', 'v1.0.0', '--by', view], {
      md: `s3/changelog-${view}.md`,
      json: `s3/changelog-${view}.json`,
    });
  const changelog = { ticket: await by('ticket'), endpoint: await by('endpoint'), model: await by('model') };
  const texts = new Map<string, string>();
  for (const name of RELEASE_REPORTS) texts.set(name, await readFile(ws.reportPath(name), 'utf8'));
  const inventory = await readFile(join(repo.dir, 'migrations.yaml'), 'utf8');
  return { inventory, verifyHistory, diff, changelog, texts };
}

const RECEIPT = `  - file: api/orders/receipt/getOrderReceipt.yaml
    new: true
    content:
      x-aspec-endpoint: GET /api/v1/orders/{orderId}/receipt
      summary: Get the receipt of an order
      tags:
        - orders
      parameters:
        - name: orderId
          in: path
          description: The order
          required: true
          schema:
            $ref: ../../../types/OrderId.yaml
      responses:
        '200':
          description: The order as it was paid
          content:
            application/json:
              schema:
                $ref: ../../../schemas/Order.yaml
        '404':
          description: No order with this id
          content:
            application/json:
              schema:
                $ref: ../../../schemas/errors/Error.yaml
`;

/**
 * S3, the stale branch: a ticket based on master right after the first merge, applied and committed but never rebased
 * or prepared, merged into the final master with plain git (no `aspec rebase`, no `prepare`) in a scratch clone that
 * is never pushed.
 */
function staleReports(name: string): { json: string } {
  return { json: `s3/stale/${name}.json` };
}

async function staleMerge(ws: Workspace, queue: Queue): Promise<StaleMerge> {
  const repo = await ws.clone('stale');
  expectExit(await ws.aspec(['git', 'install'], { in: repo }), 0);
  const old = queue.merges[0]?.commit ?? '';
  await repo.branch('SHOP-106', old);
  const args = ['migration', 'new', 'SHOP-106', 'Order receipt', '--target', old];
  expectExit(await ws.aspec(args, { in: repo, reports: staleReports('new') }), 0);
  const file = join(repo.dir, 'migrations/SHOP-106.yaml');
  await writeFile(file, replaceOnce(await readFile(file, 'utf8'), 'changes: []\n', `changes:\n${RECEIPT}`));
  const apply = expectExit(await ws.aspec(['migration', 'apply'], { in: repo, reports: staleReports('apply') }), 0);
  await repo.commitAll('SHOP-106: Order receipt');
  await repo.switch('master');
  await repo.run(['merge', '--quiet', '--ff-only', 'origin/master']);
  const merge = await repo.mergeNoFf('SHOP-106', "Merge branch 'SHOP-106'");
  const check = await ws.aspec(['check'], { in: repo, reports: staleReports('check') });
  return { apply, merge, check };
}

/** Runs S0–S3 in a new workspace with the given locale and rebase strategy. */
export async function runScenario(options: { locale: Locale; strategy: Strategy }): Promise<Scenario> {
  const ws = await createWorkspace(options.locale);
  const s0 = await runBaseline(ws);
  const tickets: Ticket[] = [];
  for (const spec of TICKETS) {
    const ticket = await writeTicket(ws, spec.id);
    ws.normalizer.sha(spec.tag, ticket.commit);
    tickets.push(ticket);
  }
  const queue = await runQueue(ws, tickets, options.strategy);
  const done = await release(ws, queue.maintainer);
  const stale = await staleMerge(ws, queue);
  return { ws, s0, tickets, queue, release: done, stale };
}
