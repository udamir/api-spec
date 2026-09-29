/**
 * POC-H2 base store stub: a local HTTP(S) server that behaves like the immutable base stores of HLD §3.3.
 *
 * Layouts:
 * - `plain`  — any path, `PUT`/`GET`/`HEAD` by path (a generic HTTP store).
 * - `gitlab` — `/api/v4/projects/<id>/packages/generic/<package>/<version>/<file>` with GitLab's name and version rules,
 *              duplicate refusal per package name and version (or per file), and `PRIVATE-TOKEN` / `JOB-TOKEN` /
 *              `Authorization: Bearer` / Basic (`<user>:<token>`) authentication.
 * - `nexus`  — `/repository/<repo>/<path>` like a Nexus raw hosted repository with redeploy disabled (400 on overwrite)
 *              and Basic authentication.
 *
 * Modes: `immutable` (refuse overwrite of an existing path), `mutable`, `lossy` (404 for configured paths), `corrupt`
 * (altered bytes on GET), `slow` (delay before answering). Every request is logged with its headers so tests can grep
 * which requests carried the token.
 */
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';

export type StubMode = 'immutable' | 'mutable' | 'lossy' | 'corrupt' | 'slow';
export type StubLayout = 'plain' | 'gitlab' | 'nexus';
export type StubAuthScheme = 'private-token' | 'job-token' | 'bearer' | 'basic';

export interface StubOptions {
  mode?: StubMode;
  layout?: StubLayout;
  /** Required credential; without it every request is accepted. */
  auth?: {
    token: string;
    /** Accepted schemes. Defaults: gitlab → private-token, job-token, bearer, basic; nexus → basic; plain → bearer. */
    accept?: StubAuthScheme[];
    /** Basic user name (Nexus user; GitLab accepts any user name with the token as password). */
    user?: string;
  };
  /** `lossy`: paths (exact request paths, or suffixes starting with `/`) that answer 404. Default: every path. */
  lossyPaths?: string[];
  /** `slow`: delay in ms for each request (default 2000). `slowRequests` limits the delay to the first N requests. */
  slowMs?: number;
  slowRequests?: number;
  /** Answer 503 to the first N requests (retry tests). */
  failFirst?: number;
  /** Redirect every request to this origin (same path) with the given status (default 307). */
  redirectTo?: string;
  redirectStatus?: number;
  /** gitlab layout: duplicate scope. `package-version` (default) refuses any second file in the same package version. */
  gitlabDuplicateScope?: 'package-version' | 'file';
  /** gitlab layout: allow duplicates (GitLab's default setting, which HLD §9.1 requires to be turned off). */
  gitlabAllowDuplicates?: boolean;
  /** gitlab: version regex (GitLab: `\A\d+\.\d+\.\d+\z`). */
  gitlabVersionPattern?: RegExp;
  /** Serve HTTPS with this key and certificate (PEM). */
  tls?: { key: string | Buffer; cert: string | Buffer };
  /** Pre-populated files (request path → bytes). */
  files?: Record<string, string | Uint8Array>;
}

export interface StubRequest {
  seq: number;
  method: string;
  path: string;
  headers: Record<string, string>;
  status: number;
  bodyLength: number;
}

export interface StoreStub {
  readonly url: string;
  readonly origin: string;
  readonly port: number;
  readonly log: StubRequest[];
  readonly files: Map<string, Uint8Array>;
  options: StubOptions;
  setMode(mode: StubMode, extra?: Partial<StubOptions>): void;
  /** Log as text, one request per line with all headers (for token greps). */
  logText(): string;
  /** Requests that carried the given secret in any header. */
  requestsCarrying(secret: string): StubRequest[];
  close(): Promise<void>;
}

const GITLAB_RE = /^\/api\/v4\/projects\/([^/]+)\/packages\/generic\/([^/]+)\/([^/]+)\/(.+)$/;
const GITLAB_NAME_RE = /^[A-Za-z0-9._+-]+$/;
const NEXUS_RE = /^\/repository\/([^/]+)\/(.+)$/;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function headersOf(req: IncomingMessage): Record<string, string> {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) h[k] = Array.isArray(v) ? v.join(', ') : v;
  return h;
}

function defaultAccept(layout: StubLayout): StubAuthScheme[] {
  return layout === 'gitlab' ? ['private-token', 'job-token', 'bearer', 'basic'] : layout === 'nexus' ? ['basic'] : ['bearer'];
}

function authorized(req: IncomingMessage, o: StubOptions, layout: StubLayout): boolean {
  if (!o.auth) return true;
  const accept = o.auth.accept ?? defaultAccept(layout);
  const t = o.auth.token;
  const h = req.headers;
  if (accept.includes('private-token') && h['private-token'] === t) return true;
  if (accept.includes('job-token') && h['job-token'] === t) return true;
  const a = h.authorization ?? '';
  if (accept.includes('bearer') && a === `Bearer ${t}`) return true;
  if (accept.includes('basic') && a.startsWith('Basic ')) {
    const dec = Buffer.from(a.slice(6), 'base64').toString('utf8');
    const i = dec.indexOf(':');
    if (i >= 0) {
      const user = dec.slice(0, i);
      const pw = dec.slice(i + 1);
      if (pw === t && (o.auth.user === undefined || o.auth.user === user)) return true;
    }
  }
  return false;
}

function corruptBytes(b: Uint8Array): Buffer {
  const out = Buffer.from(b);
  if (out.length === 0) return Buffer.from('x');
  out[out.length - 1] = out[out.length - 1]! ^ 0x20;
  return out;
}

export async function startStoreStub(opts: StubOptions = {}): Promise<StoreStub> {
  const state = { options: { ...opts } as StubOptions };
  const files = new Map<string, Uint8Array>();
  for (const [k, v] of Object.entries(opts.files ?? {})) files.set(k, typeof v === 'string' ? Buffer.from(v) : v);
  /** gitlab: package name + version → file names */
  const packages = new Map<string, Set<string>>();
  const log: StubRequest[] = [];
  let seq = 0;

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const o = state.options;
    const layout = o.layout ?? 'plain';
    const mode = o.mode ?? 'immutable';
    const my = ++seq;
    const url = new URL(req.url ?? '/', 'http://stub');
    const path = decodeURIComponent(url.pathname);
    const body = req.method === 'PUT' || req.method === 'POST' ? await readBody(req) : Buffer.alloc(0);
    const entry: StubRequest = { seq: my, method: req.method ?? '', path, headers: headersOf(req), status: 0, bodyLength: body.length };
    log.push(entry);
    const send = (status: number, payload?: string | Uint8Array, headers: Record<string, string> = {}) => {
      entry.status = status;
      const buf = payload === undefined ? Buffer.alloc(0) : typeof payload === 'string' ? Buffer.from(payload) : Buffer.from(payload);
      res.writeHead(status, { 'content-length': String(buf.length), ...headers });
      res.end(req.method === 'HEAD' ? undefined : buf);
    };

    if (mode === 'slow' && (o.slowRequests === undefined || my <= o.slowRequests)) await sleep(o.slowMs ?? 2000);
    if (res.destroyed || res.writableEnded) return;
    if (o.failFirst && my <= o.failFirst) return send(503, 'unavailable');
    if (o.redirectTo) return send(o.redirectStatus ?? 307, '', { location: o.redirectTo.replace(/\/$/, '') + req.url });
    if (!authorized(req, o, layout)) {
      return layout === 'gitlab' ? send(401, JSON.stringify({ message: '401 Unauthorized' }), { 'content-type': 'application/json' }) : send(401, 'Unauthorized', { 'www-authenticate': 'BASIC realm="Sonatype Nexus Repository Manager"' });
    }

    // layout-specific addressing
    let pkgKey: string | undefined;
    let fileName: string | undefined;
    if (layout === 'gitlab') {
      const m = GITLAB_RE.exec(path);
      if (!m) return send(404, JSON.stringify({ message: '404 Not Found' }));
      const [, , pkg, version, file] = m;
      if (!GITLAB_NAME_RE.test(pkg!) || !GITLAB_NAME_RE.test(file!)) return send(400, JSON.stringify({ error: 'package_name is invalid' }));
      if (!(o.gitlabVersionPattern ?? /^\d+\.\d+\.\d+$/).test(version!)) return send(400, JSON.stringify({ error: 'package_version is invalid' }));
      pkgKey = `${pkg}/${version}`;
      fileName = file;
    } else if (layout === 'nexus') {
      if (!NEXUS_RE.test(path)) return send(404, 'Not Found');
    }

    const lossy = mode === 'lossy' && (!o.lossyPaths || o.lossyPaths.some((p) => path === p || path.endsWith(p)));
    if (req.method === 'GET' || req.method === 'HEAD') {
      const b = files.get(path);
      if (!b || lossy) return send(404, layout === 'gitlab' ? JSON.stringify({ message: '404 Not Found' }) : 'Not Found');
      const out = mode === 'corrupt' ? corruptBytes(b) : Buffer.from(b);
      return send(200, out, { 'content-type': 'application/octet-stream', ...(req.method === 'HEAD' ? { 'content-length': String(out.length) } : {}) });
    }
    if (req.method === 'PUT') {
      const exists = files.has(path);
      if (layout === 'gitlab') {
        const set = packages.get(pkgKey!) ?? new Set<string>();
        const dup = (o.gitlabDuplicateScope ?? 'package-version') === 'package-version' ? set.size > 0 : set.has(fileName!);
        if (dup && !o.gitlabAllowDuplicates && mode !== 'mutable') return send(403, JSON.stringify({ message: '403 Forbidden - Duplicate package is not allowed' }), { 'content-type': 'application/json' });
        set.add(fileName!);
        packages.set(pkgKey!, set);
        files.set(path, body);
        return send(201, JSON.stringify({ message: '201 Created' }), { 'content-type': 'application/json' });
      }
      if (exists && mode !== 'mutable') {
        return layout === 'nexus' ? send(400, 'Repository does not allow updating assets: raw-hosted') : send(409, 'Conflict: path exists');
      }
      files.set(path, body);
      return send(exists ? 200 : 201, '');
    }
    return send(405, 'Method Not Allowed');
  };

  const onRequest = (req: IncomingMessage, res: ServerResponse) => {
    handler(req, res).catch((e) => { try { res.writeHead(500); res.end(String(e)); } catch { /* closed */ } });
  };
  const server: Server = opts.tls ? createHttpsServer({ key: opts.tls.key, cert: opts.tls.cert }, onRequest) : createHttpServer(onRequest);
  const sockets = new Set<import('node:net').Socket>();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  const origin = `${opts.tls ? 'https' : 'http'}://127.0.0.1:${port}`;
  const layout = opts.layout ?? 'plain';
  const url = layout === 'gitlab' ? `${origin}/api/v4/projects/42/packages/generic` : layout === 'nexus' ? `${origin}/repository/apispectree-bases` : `${origin}/bases`;

  return {
    url, origin, port, log, files,
    get options() { return state.options; },
    set options(v: StubOptions) { state.options = v; },
    setMode(mode: StubMode, extra: Partial<StubOptions> = {}) { state.options = { ...state.options, mode, ...extra }; },
    logText() {
      return log.map((r) => `${r.seq} ${r.method} ${r.path} ${r.status} ${Object.entries(r.headers).map(([k, v]) => `${k}=${v}`).join(' ')}`).join('\n');
    },
    requestsCarrying(secret: string) {
      const b64 = (s: string) => Buffer.from(s).toString('base64');
      return log.filter((r) => Object.values(r.headers).some((v) => v.includes(secret) || (v.startsWith('Basic ') && Buffer.from(v.slice(6), 'base64').toString('utf8').includes(secret)) || v.includes(b64(secret))));
    },
    close() {
      for (const s of sockets) s.destroy();
      return new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** A minimal forward proxy (HTTP absolute-URI forwarding and CONNECT tunnels) for HTTPS_PROXY tests; counts requests. */
export async function startProxy(): Promise<{ url: string; connects: string[]; forwards: string[]; close(): Promise<void> }> {
  const { connect } = await import('node:net');
  const { request } = await import('node:http');
  const connects: string[] = [];
  const forwards: string[] = [];
  const server = createHttpServer((req, res) => {
    forwards.push(`${req.method} ${req.url}`);
    const u = new URL(req.url ?? '');
    const up = request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: req.method, headers: req.headers }, (ur) => {
      res.writeHead(ur.statusCode ?? 502, ur.headers);
      ur.pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on('connect', (req, clientSocket, head) => {
    connects.push(req.url ?? '');
    const [host, port] = (req.url ?? '').split(':');
    const s = connect(Number(port), host!, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) s.write(head);
      s.pipe(clientSocket);
      clientSocket.pipe(s);
    });
    s.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => s.destroy());
  });
  const sockets = new Set<import('node:net').Socket>();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`, connects, forwards,
    close() { for (const s of sockets) s.destroy(); return new Promise<void>((r) => server.close(() => r())); },
  };
}
