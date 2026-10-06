/**
 * Shared fixtures for the track-W experiments (E-40 to E-43, E-54, E-55, E-60): the entity harness tree in both
 * layouts, with optional extra endpoints, value edits that keep canonical text, and git-sandbox helpers.
 */
import { posix } from 'node:path';
import { parse } from 'yaml';
import { isPlainObject } from '../../src/util/canon.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { classifyFor, loadTree, type Tree } from '../../src/layout/tree.ts';
import { loadManifest } from '../../src/layout/manifest.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { GitSandbox, withEnv, type FileMap } from '../../test/harness/gitSandbox.ts';
import { prepare, type PrepareOptions, type PrepareResult } from '../../src/workflow/prepare.ts';

export type Files = Record<string, string>;

export function manifestOf(files: Files) { return loadManifest(files['aspec.yaml']!).manifest!; }

/** Canonical text for a repository path of a tree described by `files` (manifest decides the layout). */
export function textFor(files: Files, path: string, value: unknown): string {
  const m = manifestOf(files);
  const root = m.layout.root;
  const rel = root ? path.slice(root.length + 1) : path;
  return serializeValue(value, rootContextForKind(classifyFor(rel, m.layout).kind), {});
}

export function valueOf(files: Files, path: string): any {
  const t = files[path];
  if (t === undefined) throw new Error(`no file ${path}`);
  return parse(t);
}

/** Return a copy of `files` with one file's value edited (canonical text). */
export function edit(files: Files, path: string, fn: (v: any) => any): Files {
  const v = files[path] !== undefined ? valueOf(files, path) : undefined;
  return { ...files, [path]: textFor(files, path, fn(v)) };
}

export function put(files: Files, path: string, value: unknown): Files {
  return { ...files, [path]: textFor(files, path, value) };
}

export const P = {
  core: 'api/model/CoreSymbol/CoreSymbol.yaml',
  coreRead: 'api/model/CoreSymbol/views/read.yaml',
  coreSummary: 'api/model/CoreSymbol/views/summary.yaml',
  coreCreate: 'api/model/CoreSymbol/views/create.yaml',
  coreUpdate: 'api/model/CoreSymbol/views/update.yaml',
  coreExamples: 'api/model/CoreSymbol/examples.yaml',
  schedule: 'api/model/Schedule/Schedule.yaml',
  scheduleSummary: 'api/model/Schedule/views/summary.yaml',
  scheduleExamples: 'api/model/Schedule/examples.yaml',
  lp: 'api/model/Lp/Lp.yaml',
  lpSymbol: 'api/model/LpSymbol/LpSymbol.yaml',
  enumGroup: 'api/shared/enums/SymbolGroupKind.yaml',
  error: 'api/shared/errors/CpError.yaml',
  list: 'api/paths/v1/core/symbols/getApiV1CoreSymbols.yaml',
  envelope: 'api/paths/v1/core/symbols/_schemas/CoreSymbolList.yaml',
  post: 'api/paths/v1/core/symbols/postApiV1CoreSymbols.yaml',
  get: 'api/paths/v1/core/symbols/getApiV1CoreSymbol.yaml',
  putOp: 'api/paths/v1/core/symbols/putApiV1CoreSymbol.yaml',
  del: 'api/paths/v1/core/symbols/deleteApiV1CoreSymbol.yaml',
  schedules: 'api/paths/v1/schedules/getApiV1Schedules.yaml',
  lpSymbols: 'api/paths/v1/lps/symbols/getApiV1LpsSymbols.yaml',
  lpSymbolsPost: 'api/paths/v1/lps/symbols/postApiV1LpsSymbols.yaml',
  lps: 'api/paths/v1/lps/getApiV1Lps.yaml',
  lpsPost: 'api/paths/v1/lps/postApiV1Lps.yaml',
};

/**
 * The harness tree plus extra CoreSymbol endpoints, so that CoreSymbol reaches 12 endpoints through 3 views
 * (read, summary, create; update is used by PUT only) and embedded views (LP symbols).
 */
export function wideFiles(): Files {
  let f = entityTreeFiles();
  const json = (ref: string) => ({ 'application/json': { schema: { $ref: ref } } });
  const arr = (ref: string) => ({ 'application/json': { schema: { type: 'array', items: { $ref: ref } } } });
  const m4 = '../../../../';
  const id = { name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
  const ops: [string, unknown][] = [
    ['api/paths/v1/core/symbols/clone/postApiV1CoreSymbolsClone.yaml', { 'x-aspec-route': 'POST /api/v1/core/symbols/{symbol_id}/clone', summary: 'Clone', tags: ['symbols'], parameters: [id], requestBody: { required: true, content: json(`../${m4}model/CoreSymbol/views/create.yaml`) }, responses: { '201': { description: 'Created', content: json(`../${m4}model/CoreSymbol/views/read.yaml`) } } }],
    ['api/paths/v1/core/symbols/search/getApiV1CoreSymbolsSearch.yaml', { 'x-aspec-route': 'GET /api/v1/core/symbols/search', summary: 'Search', tags: ['symbols'], responses: { '200': { description: 'Found', content: arr(`../${m4}model/CoreSymbol/views/summary.yaml`) } } }],
    ['api/paths/v1/core/symbols/export/getApiV1CoreSymbolsExport.yaml', { 'x-aspec-route': 'GET /api/v1/core/symbols/export', summary: 'Export', tags: ['symbols'], responses: { '200': { description: 'All', content: arr(`../${m4}model/CoreSymbol/views/read.yaml`) } } }],
    ['api/paths/v1/core/symbols/import/postApiV1CoreSymbolsImport.yaml', { 'x-aspec-route': 'POST /api/v1/core/symbols/import', summary: 'Import', tags: ['symbols'], requestBody: { required: true, content: arr(`../${m4}model/CoreSymbol/views/create.yaml`) }, responses: { '204': { description: 'Imported' } } }],
    ['api/paths/v1/core/symbols/history/getApiV1CoreSymbolsHistory.yaml', { 'x-aspec-route': 'GET /api/v1/core/symbols/{symbol_id}/history', summary: 'History', tags: ['symbols'], parameters: [id], responses: { '200': { description: 'Versions', content: arr(`../${m4}model/CoreSymbol/views/read.yaml`) } } }],
    ['api/paths/v1/core/symbols/recent/getApiV1CoreSymbolsRecent.yaml', { 'x-aspec-route': 'GET /api/v1/core/symbols/recent', summary: 'Recent', tags: ['symbols'], responses: { '200': { description: 'Recent', content: arr(`../${m4}model/CoreSymbol/views/summary.yaml`) } } }],
  ];
  for (const [p, v] of ops) f = put(f, p, v);
  return f;
}

/** The same tree in the `folders` layout (operations/<id>/operation.yaml, local schemas under schemas/). */
export function toFolders(files: Files): Files {
  const m = manifestOf(files);
  const root = m.layout.root;
  const moves = new Map<string, string>();
  const ops = new Map<string, string>(); // folder → opId (for _schemas owners)
  for (const p of Object.keys(files)) {
    if (!p.startsWith(`${root}/paths/`) || p.includes('/_schemas/')) continue;
    const id = posix.basename(p, '.yaml');
    moves.set(p, `${root}/operations/${id}/operation.yaml`);
    ops.set(posix.dirname(p), id);
  }
  for (const p of Object.keys(files)) {
    if (!p.includes('/_schemas/')) continue;
    const folder = posix.dirname(posix.dirname(p));
    // owner: the operation of the folder that references it (the list endpoint in the harness)
    const owner = [...moves.keys()].find((op) => posix.dirname(op) === folder && files[op]!.includes(`_schemas/${posix.basename(p)}`));
    moves.set(p, `${root}/operations/${posix.basename(owner!, '.yaml')}/schemas/${posix.basename(p)}`);
  }
  const manifest = { format: 1, name: m.name, dialect: '3.1', layout: { root } };
  const out: Files = { 'aspec.yaml': serializeValue(manifest, 'Opaque') };
  const rewrite = (from: string, to: string, v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((x) => rewrite(from, to, x));
    if (!isPlainObject(v)) return v;
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === '$ref' && typeof x === 'string' && x.endsWith('.yaml')) {
        const abs = posix.normalize(posix.join(posix.dirname(from), x));
        const target = moves.get(abs) ?? abs;
        let rel = posix.relative(posix.dirname(to), target);
        if (!rel.startsWith('.')) rel = `./${rel}`;
        o[k] = rel;
      } else o[k] = rewrite(from, to, x);
    }
    return o;
  };
  for (const [p, t] of Object.entries(files)) {
    if (p === 'aspec.yaml') continue;
    const to = moves.get(p) ?? p;
    const v = rewrite(p, to, parse(t));
    out[to] = textFor(out, to, v);
  }
  return out;
}

export async function treeOf(files: Files): Promise<Tree> {
  return loadTree(new MemoryStore(files));
}

/** Files with a set of path → value edits, for a git commit (null deletes). */
export function commitFiles(before: Files, after: Files): FileMap {
  const out: FileMap = {};
  for (const [p, t] of Object.entries(after)) if (before[p] !== t) out[p] = t;
  for (const p of Object.keys(before)) if (!(p in after)) out[p] = null;
  return out;
}

/** Run prepare inside a sandbox (git sees the sandbox environment). */
export async function prepareIn(sb: GitSandbox, o: Omit<PrepareOptions, 'cwd'>): Promise<PrepareResult> {
  return withEnv(sb.env, () => prepare({ cwd: sb.dir, engine: 'none', ...o }));
}

/** Files of the working tree of a sandbox under the given paths (tree files + manifest). */
export function sandboxFiles(sb: GitSandbox, paths: string[]): Files {
  const out: Files = {};
  for (const p of paths) if (sb.exists(p)) out[p] = sb.read(p);
  return out;
}

/** Repository files of a commit in a sandbox. */
export function filesAtRev(sb: GitSandbox, rev: string): Files {
  const out: Files = {};
  const list = sb.git(['ls-tree', '-r', '--name-only', rev]).stdout.split('\n').filter(Boolean);
  for (const p of list) out[p] = sb.git(['show', `${rev}:${p}`]).stdout;
  return out;
}

/**
 * Give entities (and optionally shared files or operations) existing revisions, and every operation consistent `uses`,
 * so a fixture looks like a tree that has been prepared before.
 */
export async function withRevisions(files: Files, revs: Record<string, { revision: number; changes: Record<string, string> }>): Promise<Files> {
  const { expectedUses } = await import('../../src/workflow/elements.ts');
  let out = { ...files };
  for (const [path, b] of Object.entries(revs)) out = edit(out, path, (v) => ({ ...v, 'x-aspec-rev': { revision: b.revision, changes: b.changes } }));
  const t = await treeOf(out);
  const revOf = (e: string) => { const r = Object.entries(revs).find(([p]) => p.endsWith(`/model/${e}/${e}.yaml`)); return r ? r[1].revision : 0; };
  for (const op of t.operationFiles()) {
    const uses = expectedUses(t, op.path, revOf);
    if (!Object.keys(uses).length) continue;
    out = edit(out, op.path, (v) => ({ ...v, 'x-aspec-rev': { ...(v['x-aspec-rev'] ?? {}), uses } }));
  }
  return out;
}
