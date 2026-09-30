import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { startStoreStub } from '../../../test/harness/storeStub.ts';
import { createBaseStore } from '../../../src/split/store.ts';
import { runSync } from '../../../src/split/sync/index.ts';

const R = '/tmp/cb/syncrepo';
rmSync(R, { recursive: true, force: true });
mkdirSync(R, { recursive: true });
cpSync('/tmp/cb/tree', R, { recursive: true });
mkdirSync(`${R}/upstream-input`, { recursive: true });
const v1 = readFileSync('data/cBridge-client.openapi.yaml', 'utf8');
writeFileSync(`${R}/upstream-input/cbridge.yaml`, v1);
const sh = (c: string) => execSync(c, { cwd: R, stdio: 'pipe' }).toString();
sh('git init -q -b main && git config user.email poc@example.com && git config user.name poc && git add -A && git commit -qm split');
const stub = await startStoreStub({ mode: 'immutable' });
const store = createBaseStore({ url: stub.url, name: 'cbridge-client', source: 'default' });
const summary = (label: string, r: Awaited<ReturnType<typeof runSync>>) => {
  const f: Record<string, number> = {};
  for (const x of r.findings ?? []) f[`${x.rule}/${x.level}`] = (f[`${x.rule}/${x.level}`] ?? 0) + 1;
  const ev: Record<string, number> = {};
  for (const e of (r.events ?? []) as { rule?: string; kind?: string }[]) ev[e.rule ?? e.kind ?? '?'] = (ev[e.rule ?? e.kind ?? '?'] ?? 0) + 1;
  console.log(label, JSON.stringify({ exit: r.exitCode, status: r.status, message: (r as { message?: string }).message, stopped: (r as { stopped?: unknown }).stopped, findings: f, conflicts: (r.conflicts ?? []).length, events: ev, writes: r.writes ? (r.writes as Map<string, unknown>).size ?? Object.keys(r.writes).length : undefined, gate: (r.gate as { ok?: boolean } | undefined)?.ok, ms: (r as { detail?: { ms?: number } }).detail?.ms }));
};
// 1. first sync with the same input
let t = performance.now();
const r1 = await runSync({ cwd: R, input: 'upstream-input/cbridge.yaml', store });
summary(`first-sync ${Math.round(performance.now() - t)}ms`, r1);
console.log(sh('git status --short | head -5'));
sh('git add -A && git commit -qm "first sync" --allow-empty');
// 2. tree edit: description on getApiV1Clients and a new property description in V1 local schema
const opf = `${R}/api/operations/getApiV1Clients/operation.yaml`;
writeFileSync(opf, readFileSync(opf, 'utf8').replace('summary: Get clients', 'summary: Get clients (tree edit)'));
sh('git commit -qam "tree edit"');
// 3. upstream v2: enum value, new property in a shared-origin copied model, summary change on same op, new operation
let v2 = v1.replace('        - ERROR\n        - NA\n      default: DISCONNECTED', '        - ERROR\n        - NA\n        - SUSPENDED\n      default: DISCONNECTED');
v2 = v2.replace('    ClientBase:\n      type: object\n      properties:\n', '    ClientBase:\n      type: object\n      properties:\n        region:\n          type: string\n          description: Client region (upstream v2)\n');
v2 = v2.replace('      summary: Get clients\n      deprecated: true', '      summary: Get all clients\n      deprecated: true');
v2 = v2.replace('  /api/v1/clients:\n', '  /api/v1/clients/count:\n    get:\n      operationId: countClients\n      summary: Count clients\n      responses:\n        "200":\n          description: OK\n          content:\n            application/json:\n              schema:\n                type: integer\n  /api/v1/clients:\n');
if (v2 === v1) throw new Error('no change');
writeFileSync(`${R}/upstream-input/cbridge.yaml`, v2);
t = performance.now();
const r2 = await runSync({ cwd: R, input: 'upstream-input/cbridge.yaml', store });
summary(`sync-v2 ${Math.round(performance.now() - t)}ms`, r2);
console.log(sh('git status --short | wc -l'), sh('git status --short | head -12'));
for (const c of (r2.conflicts ?? []).slice(0, 5)) console.log('conflict', JSON.stringify(c).slice(0, 400));
for (const e of ((r2.events ?? []) as unknown[]).slice(0, 6)) console.log('event', JSON.stringify(e).slice(0, 300));
console.log(sh('grep -n "summary" api/operations/getApiV1Clients/operation.yaml | head -2'));
console.log(sh('grep -rl "region" api/operations --include=*ClientBase.yaml | wc -l'), sh('grep -n SUSPENDED -r api/shared | head -2'));
console.log(sh('ls api/operations | grep -i count'));
await stub.close();
