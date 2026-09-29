/**
 * Base store client (DD §6.13.11, M-58; proposals P-4 store types and P-5 auth modes, decided in E-23).
 *
 * The sync record keeps the logical path `<url>/<name>/<source>/<sha256>.yaml` for every store type (HLD §3.3, TR-016).
 * Each store type maps the logical path to a physical URL:
 * - `http`, `nexus-raw`: identity.
 * - `gitlab-generic`: `<url>/<name>.<source>.<sha256>/1.0.0/<sha256>.yaml` — GitLab validates generic package versions
 *   with `\A\d+\.\d+\.\d+\z` and applies the duplicate rule per package name and version, so the hash goes into the
 *   package name and every base is its own package with the fixed version `1.0.0`. `.` separates name and source
 *   because both may contain `-`.
 *
 * Authentication (`auth`): `bearer` (default for `http` and `gitlab-generic`), `header:<Name>` (e.g. `header:PRIVATE-TOKEN`,
 * `header:JOB-TOKEN`), `basic` (default for `nexus-raw`; the token variable holds `<user>:<password>`). The token is read
 * from `env[tokenEnv]` inside one closure, sent only to the store's origin, and never appears in errors, which carry the
 * URL (without credentials) and the status only.
 */
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { connect as tlsConnect } from 'node:tls';
import { isIP } from 'node:net';
import { sha256 as sha256Of, type Sha256 } from '../util/canon.ts';
import type { Manifest } from '../layout/manifest.ts';

export type StoreType = 'http' | 'gitlab-generic' | 'nexus-raw';

export interface BaseRef { path: string; sha256: Sha256 }

export interface BaseStoreConfig {
  /** Store prefix (`split.baseStore.url`). */
  url: string;
  /** API name (`name` of the manifest). */
  name: string;
  /** Upstream source (`split.source`). */
  source: string;
  tokenEnv?: string;
  type?: StoreType;
  /** `bearer`, `basic` or `header:<Name>` (P-5). */
  auth?: string;
  /** Per-request timeout (default 30 000 ms). */
  timeoutMs?: number;
  /** Retries on 5xx, network errors and timeouts (default 3). */
  retries?: number;
  /** First backoff delay, doubled per retry (default 500 ms). */
  backoffMs?: number;
  /** Environment to read the token and proxy variables from (default `process.env`). */
  env?: Record<string, string | undefined>;
  /** Extra trusted CA certificates (PEM) for HTTPS stores. */
  ca?: string | Buffer;
  maxRedirects?: number;
}

export type BaseStoreErrorCode =
  | 'missing' | 'hash-mismatch' | 'timeout' | 'network' | 'http' | 'unauthorized' | 'redirect' | 'refused' | 'overwrite-accepted' | 'config';

/** Store failure. `exit` is the CLI exit code (3 = missing input or store problem, 2 = configuration). */
export class BaseStoreError extends Error {
  constructor(
    readonly code: BaseStoreErrorCode,
    message: string,
    readonly url?: string,
    readonly status?: number,
    readonly exit: 2 | 3 = code === 'config' ? 2 : 3,
    readonly instruction?: string,
  ) { super(message); this.name = 'BaseStoreError'; }
}

export interface ProbeResult { readable: boolean; refusesOverwrite: boolean; status: number }

export interface BaseStore {
  readonly type: StoreType;
  readonly url: string;
  /** Logical content-addressed path recorded in the sync record. */
  pathFor(sha256: Sha256): string;
  /** Physical URL for a logical path (P-4 mapping). */
  locate(path: string): string;
  /** Download and verify; exit 3 on missing base or hash mismatch. */
  get(ref: BaseRef): Promise<Uint8Array>;
  /** Upload unless the path already holds the same bytes (`created: false`). `force` skips the existence check. */
  put(bytes: Uint8Array, opts?: { force?: boolean }): Promise<{ path: string; sha256: Sha256; created: boolean }>;
  /** Read the recorded base and try to overwrite it; the store must refuse. */
  probe(ref: BaseRef): Promise<ProbeResult>;
}

export const SETUP_INSTRUCTIONS: Record<StoreType, string> = {
  http: 'The base store accepted an overwrite of an existing path. Configure it to refuse overwrites (immutable paths) and to keep every base (HLD §9.1).',
  'gitlab-generic': 'The GitLab package registry accepted a duplicate generic package. Turn off "Allow duplicates" for generic packages in the project or group settings (Settings > Packages and registries > Duplicate packages) and set no cleanup policy for the base packages (HLD §9.1).',
  'nexus-raw': 'The Nexus raw repository accepted a redeploy. Set the hosted repository\'s deployment policy to "Disable redeploy" and set no cleanup policy for the base path (HLD §9.1).',
};

const DEFAULT_AUTH: Record<StoreType, string> = { http: 'bearer', 'gitlab-generic': 'bearer', 'nexus-raw': 'basic' };
const SHA_RE = /^[0-9a-f]{64}$/;
const REFUSAL = new Set([400, 403, 405, 409, 412, 422, 423]);

/** URL without credentials, query or fragment (safe for messages). */
export function safeUrl(u: string | URL): string {
  try {
    const x = new URL(String(u));
    return `${x.protocol}//${x.host}${x.pathname}`;
  } catch { return '<invalid url>'; }
}

type AuthFn = () => Record<string, string>;

/** Build the auth header closure (P-5). The token never leaves this closure except in the request header. */
function makeAuth(mode: string, tokenEnv: string, env: Record<string, string | undefined>): AuthFn {
  const m = /^header:([A-Za-z0-9-]+)$/.exec(mode);
  if (mode !== 'bearer' && mode !== 'basic' && !m) throw new BaseStoreError('config', `split.baseStore.auth must be bearer, basic or header:<Name>, got ${JSON.stringify(mode)}`);
  return () => {
    const token = env[tokenEnv];
    if (!token) return {};
    if (mode === 'bearer') return { authorization: `Bearer ${token}` };
    if (mode === 'basic') {
      if (!token.includes(':')) throw new BaseStoreError('config', `basic auth needs <user>:<password> in the environment variable ${tokenEnv}`);
      return { authorization: `Basic ${Buffer.from(token).toString('base64')}` };
    }
    return { [m![1]!.toLowerCase()]: token };
  };
}

function proxyFor(u: URL, env: Record<string, string | undefined>): URL | undefined {
  const p = u.protocol === 'https:' ? env.HTTPS_PROXY ?? env.https_proxy : env.HTTP_PROXY ?? env.http_proxy;
  if (!p) return undefined;
  const no = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const host = u.hostname.toLowerCase();
  if (no.some((n) => n === '*' || host === n.replace(/^\./, '') || host.endsWith(n.startsWith('.') ? n : '.' + n))) return undefined;
  return new URL(p);
}

interface Resp { status: number; headers: IncomingHttpHeaders; body: Buffer }

class RequestTimeout extends Error {}

/** One HTTP exchange (no redirects, no retries); honours HTTP(S)_PROXY via absolute-URI forwarding or CONNECT. */
function exchange(u: URL, method: string, headers: Record<string, string>, body: Uint8Array | undefined, cfg: { timeoutMs: number; env: Record<string, string | undefined>; ca?: string | Buffer }): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const proxy = proxyFor(u, cfg.env);
    const hdrs: Record<string, string> = { ...headers, ...(body ? { 'content-length': String(body.length) } : {}) };
    let opts: RequestOptions;
    let reqFn = u.protocol === 'https:' ? httpsRequest : httpRequest;
    if (proxy && u.protocol === 'http:') {
      reqFn = httpRequest;
      opts = { host: proxy.hostname, port: proxy.port || 80, path: u.href, method, headers: { ...hdrs, host: u.host } };
    } else {
      opts = { host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method, headers: hdrs, ...(isIP(u.hostname) ? {} : { servername: u.hostname }), ...(cfg.ca ? { ca: cfg.ca } : {}), agent: false };
      if (proxy && u.protocol === 'https:') {
        // CONNECT tunnel through the proxy, then TLS to the store (no agent, so createConnection is used).
        delete opts.agent;
        (opts as { createConnection?: unknown }).createConnection = (_o: unknown, cb: (err: Error | null, s?: unknown) => void) => {
          const c = httpRequest({ host: proxy.hostname, port: proxy.port || 80, method: 'CONNECT', path: `${u.hostname}:${u.port || 443}`, headers: { host: `${u.hostname}:${u.port || 443}` } });
          c.on('connect', (res, socket) => {
            if (res.statusCode !== 200) { socket.destroy(); cb(new Error(`proxy CONNECT failed with ${res.statusCode}`)); return; }
            const tls = tlsConnect({ socket, host: u.hostname, ...(isIP(u.hostname) ? {} : { servername: u.hostname }), ...(cfg.ca ? { ca: cfg.ca } : {}) });
            tls.once('secureConnect', () => cb(null, tls));
            tls.once('error', (e) => cb(e));
          });
          c.on('error', (e) => cb(e));
          c.end();
          return undefined;
        };
      }
    }
    const req = reqFn(opts, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }); });
      res.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    const timer = setTimeout(() => { req.destroy(new RequestTimeout('timeout')); }, cfg.timeoutMs);
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    if (body) req.end(Buffer.from(body)); else req.end();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createBaseStore(cfg: BaseStoreConfig): BaseStore {
  const type: StoreType = cfg.type ?? 'http';
  const env = cfg.env ?? process.env;
  const tokenEnv = cfg.tokenEnv ?? 'APISPECTREE_BASE_TOKEN';
  const auth = makeAuth(cfg.auth ?? DEFAULT_AUTH[type], tokenEnv, env);
  const timeoutMs = cfg.timeoutMs ?? 30_000;
  const retries = cfg.retries ?? 3;
  const backoffMs = cfg.backoffMs ?? 500;
  const maxRedirects = cfg.maxRedirects ?? 5;
  const url = cfg.url.replace(/\/+$/, '');
  let base: URL;
  try { base = new URL(url); } catch { throw new BaseStoreError('config', `split.baseStore.url is not a URL: ${safeUrl(url)}`); }
  if (base.username || base.password) throw new BaseStoreError('config', 'split.baseStore.url must not contain credentials; use the token environment variable');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(cfg.name) || !/^[a-z0-9][a-z0-9-]*$/.test(cfg.source)) throw new BaseStoreError('config', 'name and source must match ^[a-z0-9][a-z0-9-]*$');
  const origin = base.origin;
  const prefix = `${url}/${cfg.name}/${cfg.source}/`;

  const pathFor = (sha: Sha256) => `${prefix}${sha}.yaml`;
  const shaOfPath = (path: string): Sha256 => {
    const rest = path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
    const m = rest ? /^([0-9a-f]{64})\.yaml$/.exec(rest) : null;
    if (!m) throw new BaseStoreError('config', `base path ${safeUrl(path)} is not of the form ${safeUrl(prefix)}<sha256>.yaml`);
    return m[1]!;
  };
  const locate = (path: string): string => {
    const sha = shaOfPath(path);
    if (type === 'gitlab-generic') return `${url}/${cfg.name}.${cfg.source}.${sha}/1.0.0/${sha}.yaml`;
    return path;
  };

  /** Request with same-origin redirects, timeouts and retries (5xx, network, timeout); no retries on 4xx. */
  async function call(method: string, target: string, body?: Uint8Array): Promise<Resp> {
    let attempt = 0;
    for (;;) {
      try {
        let u = new URL(target);
        let m = method;
        for (let hop = 0; ; hop++) {
          if (u.origin !== origin) throw new BaseStoreError('redirect', `refused request to another origin: ${safeUrl(u)}`, safeUrl(u));
          const r = await exchange(u, m, { accept: '*/*', 'user-agent': 'apicli', ...auth() }, m === 'PUT' ? body : undefined, { timeoutMs, env, ...(cfg.ca ? { ca: cfg.ca } : {}) });
          if ([301, 302, 303, 307, 308].includes(r.status) && r.headers.location) {
            const next = new URL(r.headers.location, u);
            if (next.origin !== origin) throw new BaseStoreError('redirect', `refused redirect from ${safeUrl(u)} to another origin ${next.origin}; the token is sent only to ${origin}`, safeUrl(u), r.status);
            if (hop >= maxRedirects) throw new BaseStoreError('http', `too many redirects at ${safeUrl(u)}`, safeUrl(u), r.status);
            if (r.status === 303) m = 'GET';
            u = next;
            continue;
          }
          if (r.status >= 500 && attempt < retries) throw Object.assign(new Error('retryable'), { retryableStatus: r.status });
          if (r.status >= 500) throw new BaseStoreError('http', `${method} ${safeUrl(target)} failed with status ${r.status} after ${attempt + 1} attempts`, safeUrl(target), r.status);
          if (r.status === 401) throw new BaseStoreError('unauthorized', `${method} ${safeUrl(target)} was rejected with status 401; check the token in ${tokenEnv} and split.baseStore.auth`, safeUrl(target), 401);
          return r;
        }
      } catch (e) {
        if (e instanceof BaseStoreError) throw e;
        const isTimeout = e instanceof RequestTimeout || (e as { cause?: unknown }).cause instanceof RequestTimeout || String((e as Error).message) === 'timeout';
        if (attempt < retries) { await sleep(backoffMs * 2 ** attempt); attempt++; continue; }
        if (isTimeout) throw new BaseStoreError('timeout', `${method} ${safeUrl(target)} timed out after ${timeoutMs} ms (${attempt + 1} attempts)`, safeUrl(target));
        const st = (e as { retryableStatus?: number }).retryableStatus;
        if (st) throw new BaseStoreError('http', `${method} ${safeUrl(target)} failed with status ${st} after ${attempt + 1} attempts`, safeUrl(target), st);
        throw new BaseStoreError('network', `${method} ${safeUrl(target)} failed: ${(e as NodeJS.ErrnoException).code ?? 'network error'} (${attempt + 1} attempts)`, safeUrl(target));
      }
    }
  }

  async function get(ref: BaseRef): Promise<Uint8Array> {
    if (!SHA_RE.test(ref.sha256)) throw new BaseStoreError('config', 'recorded base sha256 is not 64 lowercase hex digits');
    if (shaOfPath(ref.path) !== ref.sha256) throw new BaseStoreError('config', `base path ${safeUrl(ref.path)} does not end in the recorded sha256`);
    const target = locate(ref.path);
    const r = await call('GET', target);
    if (r.status === 404 || r.status === 410) throw new BaseStoreError('missing', `base is missing from the store: ${safeUrl(ref.path)} (use --base-file to recover)`, safeUrl(ref.path), r.status);
    if (r.status !== 200) throw new BaseStoreError('http', `GET ${safeUrl(target)} failed with status ${r.status}`, safeUrl(target), r.status);
    const got = sha256Of(r.body);
    if (got !== ref.sha256) throw new BaseStoreError('hash-mismatch', `base ${safeUrl(ref.path)} has sha256 ${got}, the record says ${ref.sha256}`, safeUrl(ref.path), r.status);
    return new Uint8Array(r.body);
  }

  async function exists(target: string): Promise<boolean> {
    let r = await call('HEAD', target);
    if (r.status === 405 || r.status === 501) r = await call('GET', target);
    if (r.status === 200) return true;
    if (r.status === 404 || r.status === 410) return false;
    throw new BaseStoreError('http', `HEAD ${safeUrl(target)} failed with status ${r.status}`, safeUrl(target), r.status);
  }

  async function put(bytes: Uint8Array, opts: { force?: boolean } = {}): Promise<{ path: string; sha256: Sha256; created: boolean }> {
    const sha = sha256Of(bytes);
    const path = pathFor(sha);
    const target = locate(path);
    if (!opts.force && await exists(target)) {
      await get({ path, sha256: sha });
      return { path, sha256: sha, created: false };
    }
    const r = await call('PUT', target, bytes);
    if (r.status >= 200 && r.status < 300) return { path, sha256: sha, created: true };
    if (REFUSAL.has(r.status)) {
      if (!opts.force) {
        // Lost a race with another uploader: accept when the stored bytes are ours.
        try { await get({ path, sha256: sha }); return { path, sha256: sha, created: false }; } catch { /* fall through */ }
      }
      throw new BaseStoreError('refused', `PUT ${safeUrl(target)} was refused with status ${r.status}`, safeUrl(target), r.status);
    }
    throw new BaseStoreError('http', `PUT ${safeUrl(target)} failed with status ${r.status}`, safeUrl(target), r.status);
  }

  async function probe(ref: BaseRef): Promise<ProbeResult> {
    const bytes = await get(ref);
    try {
      await put(bytes, { force: true });
      return { readable: true, refusesOverwrite: false, status: 200 };
    } catch (e) {
      if (e instanceof BaseStoreError && e.code === 'refused') return { readable: true, refusesOverwrite: true, status: e.status ?? 0 };
      throw e;
    }
  }

  return { type, url, pathFor, locate, get, put, probe };
}

/** `split --sync --dry-run` probe: exit 3 with the store type's setup instruction when the store accepts an overwrite. */
export async function probeOrThrow(store: BaseStore, ref: BaseRef): Promise<ProbeResult> {
  const r = await store.probe(ref);
  if (!r.refusesOverwrite) throw new BaseStoreError('overwrite-accepted', `${SETUP_INSTRUCTIONS[store.type]} (probe of ${safeUrl(ref.path)})`, safeUrl(ref.path), r.status, 3, SETUP_INSTRUCTIONS[store.type]);
  return r;
}

/** Store client from the manifest (`split.baseStore`), or undefined when none is configured. */
export function baseStoreFromManifest(m: Manifest, opts: Omit<BaseStoreConfig, 'url' | 'name' | 'source' | 'tokenEnv' | 'type' | 'auth'> = {}): BaseStore | undefined {
  const s = m.split.baseStore;
  if (!s) return undefined;
  return createBaseStore({ ...opts, url: s.url, name: m.name, source: m.split.source, tokenEnv: s.tokenEnv ?? 'APISPECTREE_BASE_TOKEN', ...(s.type ? { type: s.type } : {}), ...(s.auth ? { auth: s.auth } : {}) });
}
