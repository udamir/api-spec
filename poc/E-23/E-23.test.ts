import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Socket } from 'node:net';
import { randomBytes } from 'node:crypto';
import { startStoreStub, startProxy, type StoreStub, type StubOptions } from '../../test/harness/storeStub.ts';
import { createBaseStore, probeOrThrow, BaseStoreError, SETUP_INSTRUCTIONS, type BaseStoreConfig, type StoreType } from '../../src/split/store.ts';
import { validateSyncRecord, serializeSyncRecord, validateSyncState, type SyncRecord } from '../../src/split/syncRecord.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { sha256 } from '../../src/util/canon.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { measure, note, tempDir, rmDir, POC_ROOT } from '../lib.ts';

const E = 'E-23';
/** Distinctive secret; TC-E23-11 greps every captured output for it. */
const TOKEN = `glpat-POCSECRET-${randomBytes(6).toString('hex')}`;
const NEXUS_USER = 'apicli-bot';
const captured: string[] = [];
const stubs: StoreStub[] = [];

const base1 = new TextEncoder().encode('openapi: 3.1.0\ninfo:\n  title: Upstream\n  version: 1.0.0\npaths: {}\n');
const base2 = new TextEncoder().encode('openapi: 3.1.0\ninfo:\n  title: Upstream\n  version: 1.1.0\npaths: {}\n');

async function stub(o: StubOptions): Promise<StoreStub> {
  const s = await startStoreStub(o);
  stubs.push(s);
  return s;
}
function client(s: StoreStub, extra: Partial<BaseStoreConfig> = {}) {
  const type: StoreType = s.options.layout === 'gitlab' ? 'gitlab-generic' : s.options.layout === 'nexus' ? 'nexus-raw' : 'http';
  const token = type === 'nexus-raw' ? `${NEXUS_USER}:${TOKEN}` : TOKEN;
  return createBaseStore({ url: s.url, name: 'orders-api', source: 'default', type, tokenEnv: 'POC_BASE_TOKEN', env: { POC_BASE_TOKEN: token }, timeoutMs: 2000, backoffMs: 5, ...extra });
}
async function expectStoreError(p: Promise<unknown>): Promise<BaseStoreError> {
  try { await p; } catch (e) {
    captured.push(String(e), (e as Error).stack ?? '', JSON.stringify(e));
    expect(e).toBeInstanceOf(BaseStoreError);
    return e as BaseStoreError;
  }
  throw new Error('expected a BaseStoreError');
}
const layouts: { layout: StubOptions['layout']; auth: StubOptions['auth'] }[] = [
  { layout: 'plain', auth: { token: TOKEN } },
  { layout: 'gitlab', auth: { token: TOKEN } },
  { layout: 'nexus', auth: { token: TOKEN, user: NEXUS_USER } },
];

afterAll(async () => { for (const s of stubs) await s.close(); });

describe('E-23 base store behaviour', () => {
  it('TC-E23-01 put new base, get it: content-addressed path, hash verified', async () => {
    for (const l of layouts) {
      const s = await stub({ mode: 'immutable', ...l });
      const c = client(s);
      const r = await c.put(base1);
      expect(r.created).toBe(true);
      expect(r.sha256).toBe(sha256(base1));
      expect(r.path).toBe(`${s.url}/orders-api/default/${sha256(base1)}.yaml`);
      const got = await c.get({ path: r.path, sha256: r.sha256 });
      expect(sha256(got)).toBe(r.sha256);
      const physical = new URL(c.locate(r.path)).pathname;
      expect(s.files.has(physical)).toBe(true);
      measure(E, `physicalPath.${l.layout}`, physical.replaceAll(sha256(base1), '<sha256>'));
    }
  });

  it('TC-E23-02 put same base again is not re-uploaded (created: false)', async () => {
    for (const l of layouts) {
      const s = await stub({ mode: 'immutable', ...l });
      const c = client(s);
      await c.put(base1);
      const again = await c.put(base1);
      expect(again.created).toBe(false);
      expect(s.log.filter((r) => r.method === 'PUT').length).toBe(1);
    }
  });

  it('TC-E23-03 two different bases under the same <name>/<source> on the GitLab and Nexus emulations', async () => {
    for (const l of layouts) {
      const s = await stub({ mode: 'immutable', ...l });
      const c = client(s);
      const a = await c.put(base1);
      const b = await c.put(base2);
      expect(a.created && b.created).toBe(true);
      expect(Buffer.from(await c.get(a)).equals(Buffer.from(base1))).toBe(true);
      expect(Buffer.from(await c.get(b)).equals(Buffer.from(base2))).toBe(true);
    }
    // The HLD layout without the P-4 mapping fails on GitLab: a hash in the version is rejected by the version rule,
    // and one shared version per <name>/<source> is refused by the per-package-version duplicate rule.
    const g = await stub({ mode: 'immutable', layout: 'gitlab', auth: { token: TOKEN } });
    const naive = (sha: string, version: string) => fetch(`${g.url}/orders-api/${version}/${sha}.yaml`, { method: 'PUT', body: base1, headers: { 'PRIVATE-TOKEN': TOKEN } }).then((r) => r.status);
    expect(await naive(sha256(base1), 'default')).toBe(400);
    expect(await naive(sha256(base1), '0.0.0-' + sha256(base1).slice(0, 12))).toBe(400);
    expect(await naive(sha256(base1), '1.0.0')).toBe(201);
    expect(await naive(sha256(base2), '1.0.0')).toBe(403);
    note(E, 'P-4 decided: the sync record keeps the logical path <url>/<name>/<source>/<sha256>.yaml for every store type (TR-016 unchanged). split.baseStore.type maps it: http and nexus-raw use it as is; gitlab-generic uses <url>/<name>.<source>.<sha256>/1.0.0/<sha256>.yaml with url = <gitlab>/api/v4/projects/<id>/packages/generic. The DD suggestion (package_version = 0.0.0-<sha256 prefix>) does not work: GitLab documents generic package versions as \\A\\d+\\.\\d+\\.\\d+\\z, so the hash goes into the package name, and "." separates name and source because both may contain "-". Cost: one GitLab package per base in the registry UI.');
  });
  it.skip('TC-E23-03r two different bases on a real GitLab sandbox and a real Nexus (pending: no real store in this environment)', () => {});

  it('TC-E23-04 forced second upload to an existing path is refused by each store', async () => {
    const statuses: Record<string, number> = {};
    for (const l of layouts) {
      const s = await stub({ mode: 'immutable', ...l });
      const c = client(s);
      await c.put(base1);
      const e = await expectStoreError(c.put(base1, { force: true }));
      expect(e.code).toBe('refused');
      statuses[l.layout!] = e.status!;
    }
    expect(statuses).toEqual({ plain: 409, gitlab: 403, nexus: 400 });
    measure(E, 'overwriteRefusalStatus', statuses);
    note(E, 'Real stores: no GitLab credentials in this environment; a local Nexus (docker pull sonatype/nexus3) did not finish pulling within 12 minutes, so it was abandoned per the 5-minute budget. The -r cases are pending and the stub emulations (GitLab generic packages with per-package-version duplicate refusal and PRIVATE-TOKEN/JOB-TOKEN/Bearer/Basic auth; Nexus raw with redeploy disabled and Basic auth) stand in. See poc/E-23/store-mapping.md for the setup to run them.');

  });
  it.skip('TC-E23-04r forced overwrite on a real GitLab sandbox and a real Nexus (pending: no real store in this environment)', () => {});

  it('TC-E23-05 probe against immutable stores: refusesOverwrite true', async () => {
    for (const l of layouts) {
      const s = await stub({ mode: 'immutable', ...l });
      const c = client(s);
      const ref = await c.put(base1);
      const r = await probeOrThrow(c, ref);
      expect(r).toMatchObject({ readable: true, refusesOverwrite: true });
    }
  });
  it.skip('TC-E23-05r probe against real stores (pending: no real store in this environment)', () => {});

  it('TC-E23-06 probe against a mutable store: exit 3 with the setup instruction', async () => {
    const cases: [StubOptions, StoreType][] = [
      [{ mode: 'mutable', layout: 'plain' }, 'http'],
      [{ mode: 'immutable', layout: 'gitlab', gitlabAllowDuplicates: true }, 'gitlab-generic'],
      [{ mode: 'mutable', layout: 'nexus' }, 'nexus-raw'],
    ];
    for (const [o, type] of cases) {
      const s = await stub(o);
      const c = client(s);
      const ref = await c.put(base1);
      expect((await c.probe(ref)).refusesOverwrite).toBe(false);
      const e = await expectStoreError(probeOrThrow(c, ref));
      expect(e.code).toBe('overwrite-accepted');
      expect(e.exit).toBe(3);
      expect(e.instruction).toBe(SETUP_INSTRUCTIONS[type]);
    }
  });

  it('TC-E23-07 corrupt store: hash mismatch, exit 3', async () => {
    const s = await stub({ mode: 'immutable', layout: 'plain' });
    const c = client(s);
    const ref = await c.put(base1);
    s.setMode('corrupt');
    const e = await expectStoreError(c.get(ref));
    expect(e.code).toBe('hash-mismatch');
    expect(e.exit).toBe(3);
    // put of the same base against a corrupt existing copy is not a silent success
    const e2 = await expectStoreError(c.put(base1));
    expect(e2.code).toBe('hash-mismatch');
  });

  it('TC-E23-08 lossy store: missing base, exit 3 naming the path', async () => {
    const s = await stub({ mode: 'immutable', layout: 'gitlab', auth: { token: TOKEN } });
    const c = client(s);
    const ref = await c.put(base1);
    s.setMode('lossy', { lossyPaths: [`/${sha256(base1)}.yaml`] });
    const e = await expectStoreError(c.get(ref));
    expect(e.code).toBe('missing');
    expect(e.exit).toBe(3);
    expect(e.message).toContain(ref.path);
    expect(e.message).toContain('--base-file');
  });

  it('TC-E23-09 slow store: timeout, retries, then exit 3; 5xx retried, 4xx not', async () => {
    const s = await stub({ mode: 'slow', layout: 'plain', slowMs: 800 });
    const c = client(s, { timeoutMs: 150, retries: 3, backoffMs: 10 });
    const t0 = performance.now();
    const e = await expectStoreError(c.get({ path: `${s.url}/orders-api/default/${sha256(base1)}.yaml`, sha256: sha256(base1) }));
    measure(E, 'slowStoreFailMs', Math.round(performance.now() - t0));
    expect(e.code).toBe('timeout');
    expect(e.exit).toBe(3);
    expect(s.log.length).toBe(4);
    // transient 5xx: recovered by retries
    const f = await stub({ mode: 'immutable', layout: 'plain', failFirst: 2 });
    const cf = client(f, { retries: 3, backoffMs: 10 });
    expect((await cf.put(base1)).created).toBe(true);
    expect(f.log.slice(0, 2).map((r) => r.status)).toEqual([503, 503]);
    // 4xx: no retry
    const n = await stub({ mode: 'immutable', layout: 'plain', auth: { token: 'other' } });
    const cn = client(n, { retries: 3, backoffMs: 10 });
    const e4 = await expectStoreError(cn.put(base1));
    expect(e4.code).toBe('unauthorized');
    expect(n.log.length).toBe(1);
  });

  it('TC-E23-10 redirect to another origin is refused and the token is not sent there', async () => {
    const other = await stub({ mode: 'immutable', layout: 'plain' });
    const s = await stub({ mode: 'immutable', layout: 'plain', auth: { token: TOKEN }, redirectTo: other.origin });
    const c = client(s);
    const e = await expectStoreError(c.put(base1));
    expect(e.code).toBe('redirect');
    expect(other.log.length).toBe(0);
    expect(other.requestsCarrying(TOKEN)).toEqual([]);
    const e2 = await expectStoreError(c.get({ path: `${s.url}/orders-api/default/${sha256(base1)}.yaml`, sha256: sha256(base1) }));
    expect(e2.code).toBe('redirect');
    expect(other.log.length).toBe(0);
    expect(s.requestsCarrying(TOKEN).length).toBeGreaterThan(0);
  });

  it('TC-E23-12 upload through HTTPS_PROXY works', async () => {
    const dir = tempDir('e23-tls-');
    try {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
      const key = readFileSync(join(dir, 'k.pem'));
      const cert = readFileSync(join(dir, 'c.pem'));
      const s = await stub({ mode: 'immutable', layout: 'plain', auth: { token: TOKEN }, tls: { key, cert } });
      const proxy = await startProxy();
      try {
        const c = client(s, { ca: cert, env: { POC_BASE_TOKEN: TOKEN, HTTPS_PROXY: proxy.url } });
        const r = await c.put(base1);
        expect(r.created).toBe(true);
        expect(sha256(await c.get(r))).toBe(r.sha256);
        expect(proxy.connects.length).toBeGreaterThan(0);
        expect(proxy.connects[0]).toBe(`127.0.0.1:${s.port}`);
        // NO_PROXY bypasses the proxy
        const before = proxy.connects.length;
        const c2 = client(s, { ca: cert, env: { POC_BASE_TOKEN: TOKEN, HTTPS_PROXY: proxy.url, NO_PROXY: '127.0.0.1' } });
        await c2.get(r);
        expect(proxy.connects.length).toBe(before);
      } finally { await proxy.close(); }
      note(E, 'HTTPS_PROXY/HTTP_PROXY/NO_PROXY are implemented in the client (CONNECT tunnel for https, absolute-URI forwarding for http) with node:http/https; Node fetch honours proxy variables only with NODE_USE_ENV_PROXY=1 at process start, so the client does not use fetch. Extra CAs (self-signed stores) come from split.baseStore-independent client option ca (CLI: NODE_EXTRA_CA_CERTS).');
    } finally { rmDir(dir); }
  });

  it('TC-E23-13 TR-016: malformed JSON, wrong URL prefix, wrong hash suffix, extra file; offline', async () => {
    const storeUrl = 'https://packages.example.com/bases';
    const manifest = serializeValue({ format: 1, name: 'orders-api', dialect: '3.1', layout: { root: 'api' }, split: { source: 'default', baseStore: { url: storeUrl, tokenEnv: 'APISPECTREE_BASE_TOKEN' } } }, 'Opaque');
    const sha = sha256(base1);
    const good: SyncRecord = {
      schema: 'apispectree-sync-record/1', source: 'default',
      input: { origin: 'https://example.org/openapi.yaml', digest: `sha256:${sha256(base2)}` },
      base: { path: `${storeUrl}/orders-api/default/${sha}.yaml`, sha256: sha },
      splitProfile: 1, apicliVersion: '0.0.0-poc', postSyncTreeDigest: `sha256:${sha}`,
    };
    const orig = Socket.prototype.connect;
    let connects = 0;
    Socket.prototype.connect = function () { connects++; throw new Error('network disabled in TC-E23-13'); } as typeof orig;
    try {
      const run = async (files: Record<string, string>) => {
        const t = await loadTree(new MemoryStore({ ...sampleTreeFiles(), 'apispectree.yaml': manifest, ...files }));
        return validateSyncRecord(t);
      };
      expect(await run({ 'api/upstream/default.sync.json': serializeSyncRecord(good) })).toEqual([]);
      const cases: [string, Record<string, string>, string][] = [
        ['malformed JSON', { 'api/upstream/default.sync.json': serializeSyncRecord(good).slice(0, -3) }, 'sync-record-malformed'],
        ['wrong URL prefix', { 'api/upstream/default.sync.json': serializeSyncRecord({ ...good, base: { path: `https://evil.example.net/bases/orders-api/default/${sha}.yaml`, sha256: sha } }) }, 'sync-record-prefix'],
        ['wrong hash suffix', { 'api/upstream/default.sync.json': serializeSyncRecord({ ...good, base: { path: `${storeUrl}/orders-api/default/${sha256(base2)}.yaml`, sha256: sha } }) }, 'sync-record-suffix'],
        ['extra file in upstream/', { 'api/upstream/default.sync.json': serializeSyncRecord(good), 'api/upstream/notes.txt': 'hello\n' }, 'upstream-extra-file'],
        ['schema violation', { 'api/upstream/default.sync.json': serializeSyncRecord({ ...good, splitProfile: 0 }) }, 'sync-record-schema'],
      ];
      const counts: Record<string, number> = {};
      for (const [name, files, template] of cases) {
        const fs = await run(files);
        counts[name] = fs.length;
        expect(fs.map((f) => [f.rule, f.message.template]), name).toEqual([['TR-016', template]]);
      }
      measure(E, 'tr016FindingsPerCase', counts);
    } finally { Socket.prototype.connect = orig; }
    expect(connects).toBe(0);
    // record bytes keep Appendix B.1 key order; sync state schema accepts the B.2 example shape
    expect(Object.keys(JSON.parse(serializeSyncRecord({ ...good, splitProfile: 1 })))).toEqual(['schema', 'source', 'input', 'base', 'splitProfile', 'apicliVersion', 'postSyncTreeDigest']);
    expect(validateSyncState({
      schema: 'apispectree-sync-state/1', key: `sync:default:${sha}`, inputs: { base: sha256(base2), input: sha, treeBefore: `sha256:${sha}` },
      conflicts: [{ id: '3f9a0c21b7de', rule: 'SP-002', mg: 'MG-001', file: 'api/operations/v1GetOrder/operation.yaml', identityPath: '/responses/200', state: 'open', validTakes: ['current', 'incoming', 'base'] }],
      groups: [], pendingRecord: good,
    })).toEqual([]);
    expect(validateSyncState({ schema: 'apispectree-sync-state/1', key: 'sync:default:x', inputs: {}, conflicts: [], groups: [] }).length).toBeGreaterThan(0);
    note(E, 'Appendix B.1/B.2 digest formats are mixed: input.digest and postSyncTreeDigest carry a "sha256:" prefix, base.sha256 and sync-state inputs.base/inputs.input are bare hex, inputs.treeBefore is prefixed. The schemas follow the DD literally; one convention (prefixed everywhere except base.sha256, which must equal the path suffix) would be simpler.');
    note(E, 'TR-016 is checked as five findings kinds: malformed JSON, schema violation (first error, count of the rest), base path prefix (split.baseStore.url, then <name>/<source>/), suffix (<base.sha256>.yaml), and any other file in upstream/. The loader also reports extra upstream files as TR-001; check should suppress TR-001 for paths under upstream/ so one problem gives one finding. A base with no split.baseStore.url in the manifest is also TR-016.');
  });

  it('TC-E23-14 GitLab auth with PRIVATE-TOKEN, JOB-TOKEN and Bearer; Nexus with Basic', async () => {
    const combos: Record<string, string> = {};
    const g = await stub({ mode: 'immutable', layout: 'gitlab', auth: { token: TOKEN } });
    for (const auth of ['header:PRIVATE-TOKEN', 'header:JOB-TOKEN', 'bearer']) {
      const s = await stub({ mode: 'immutable', layout: 'gitlab', auth: { token: TOKEN } });
      const c = client(s, { auth });
      const r = await c.put(base1);
      await c.get(r);
      combos[`gitlab-generic ${auth}`] = 'works';
    }
    const cb = client(g, { auth: 'basic', env: { POC_BASE_TOKEN: `gitlab-ci-token:${TOKEN}` } });
    await cb.put(base1);
    combos['gitlab-generic basic (<user>:<token>)'] = 'works';
    const n = await stub({ mode: 'immutable', layout: 'nexus', auth: { token: TOKEN, user: NEXUS_USER } });
    const cn = client(n);
    const r = await cn.put(base1);
    await cn.get(r);
    combos['nexus-raw basic'] = 'works';
    const e = await expectStoreError(client(n, { auth: 'bearer', env: { POC_BASE_TOKEN: TOKEN } }).get(r));
    expect(e.code).toBe('unauthorized');
    combos['nexus-raw bearer'] = 'rejected (401)';
    const bad = await expectStoreError(Promise.resolve().then(() => client(n, { auth: 'token' })));
    expect(bad.exit).toBe(2);
    measure(E, 'authCombinations', combos);
    note(E, 'P-5 decided: split.baseStore.auth = bearer (default for http and gitlab-generic) | header:<Name> (GitLab: header:PRIVATE-TOKEN for personal/project/group tokens, header:JOB-TOKEN with tokenEnv CI_JOB_TOKEN in CI) | basic (default for nexus-raw; the token variable holds <user>:<password>, GitLab also accepts gitlab-ci-token:<job token>). The token stays in the environment. Verified against the stub emulation only; real GitLab/Nexus verification is pending (no credentials or store in this environment).');
  });
  it.skip('TC-E23-14r auth combinations on real GitLab and Nexus (pending: no real store in this environment)', () => {});

  it('TC-E23-11 the token appears in no report, log, state file or error output of the suite', async () => {
    const hay: string[] = [...captured];
    const measureDir = join(POC_ROOT, 'results', '.measure');
    if (existsSync(measureDir)) for (const f of readdirSync(measureDir)) if (f.startsWith(E)) hay.push(readFileSync(join(measureDir, f), 'utf8'));
    const resultFile = join(POC_ROOT, 'results', `${E}.json`);
    if (existsSync(resultFile)) hay.push(readFileSync(resultFile, 'utf8'));
    const variants = [TOKEN, Buffer.from(TOKEN).toString('base64'), Buffer.from(`${NEXUS_USER}:${TOKEN}`).toString('base64'), Buffer.from(`gitlab-ci-token:${TOKEN}`).toString('base64')];
    const hits = hay.filter((h) => variants.some((v) => h.includes(v)));
    expect(captured.length).toBeGreaterThan(10);
    expect(hits).toEqual([]);
    measure(E, 'tokenGrep', { scannedTexts: hay.length, matches: hits.length });
    // the stub logs show the token only on requests to the store's own origin
    for (const s of stubs) for (const r of s.requestsCarrying(TOKEN)) expect(`${r.method} ${r.path}`).toMatch(/^(GET|PUT|HEAD) \//);
  });
});
