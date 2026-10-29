/**
 * Root index (decision 55): with `layout.rootIndex` (default on for `style: paths`), `openapi.yaml` lists every
 * operation under `paths` and `webhooks` as a per-method `$ref` to its operation file, so the root file reads as the
 * entry point of the API. The index is derived from each operation file's route extension, which stays the identity:
 * assembly and the reference graph ignore it, `check` reports drift (TR-016) and writing commands regenerate it.
 */
import { posix } from 'node:path';
import { deepEqual, isPlainObject } from '../util/canon.ts';
import { parseYaml } from '../yaml/parse.ts';
import { removeAt, setAt } from '../yaml/edit.ts';
import { serializeDoc } from '../yaml/serialize.ts';
import { orderValue } from '../normalize/order.ts';
import type { Manifest } from './manifest.ts';
import type { Route, Tree } from './tree.ts';
import type { RepoPath } from '../store/store.ts';

export const INDEX_KEYS = ['paths', 'webhooks'] as const;

export interface RootIndex { paths?: Record<string, Record<string, { $ref: string }>>; webhooks?: Record<string, Record<string, { $ref: string }>> }

export function rootIndexEnabled(layout: Pick<Manifest['layout'], 'rootIndex' | 'style'>): boolean {
  return layout.rootIndex ?? layout.style === 'paths';
}

/** The index for a set of operation files (repository paths) and their routes, with references relative to the root file. */
export function buildRootIndex(rootPath: RepoPath, ops: Iterable<{ file: RepoPath; route: Route }>): RootIndex {
  const paths: Record<string, Record<string, { $ref: string }>> = {};
  const webhooks: Record<string, Record<string, { $ref: string }>> = {};
  const dir = posix.dirname(rootPath);
  for (const { file, route } of ops) {
    const ref = { $ref: './' + posix.relative(dir, file) };
    const method = route.method.toLowerCase();
    if (route.kind === 'path') (paths[route.path] ??= {})[method] = ref;
    else (webhooks[route.name] ??= {})[method] = ref;
  }
  return orderValue({ ...(Object.keys(paths).length ? { paths } : {}), ...(Object.keys(webhooks).length ? { webhooks } : {}) }, 'OpenAPI') as RootIndex;
}

/** The index a tree should have; `overrides` replaces operation routes by path (null = the file is gone). */
export function expectedRootIndex(tree: Tree, overrides?: Map<RepoPath, Route | null>): RootIndex {
  const ops = new Map<RepoPath, Route>();
  for (const op of tree.operations.values()) if (op.file && op.route) ops.set(op.file, op.route);
  for (const [p, r] of overrides ?? []) { if (r) ops.set(p, r); else ops.delete(p); }
  return buildRootIndex(tree.repo('openapi.yaml'), [...ops].map(([file, route]) => ({ file, route })));
}

/** The index part of a root value as it is written. */
export function actualRootIndex(rootValue: unknown): RootIndex {
  if (!isPlainObject(rootValue)) return {};
  const out: RootIndex = {};
  for (const k of INDEX_KEYS) if (rootValue[k] !== undefined) out[k] = rootValue[k] as RootIndex[typeof k];
  return out;
}

/** A root value without its index (what assembly and the reference graph read). */
export function stripRootIndex<T>(rootValue: T): T {
  if (!isPlainObject(rootValue) || !INDEX_KEYS.some((k) => k in rootValue)) return rootValue;
  const v: Record<string, unknown> = { ...rootValue };
  for (const k of INDEX_KEYS) delete v[k];
  return v as T;
}

export function sameRootIndex(a: RootIndex, b: RootIndex): boolean {
  return INDEX_KEYS.every((k) => deepEqual(a[k] ?? {}, b[k] ?? {}));
}

/** Root file text with its index replaced; comments and every other entry are kept. */
export function writeRootIndex(rootText: string, index: RootIndex): string {
  const p = parseYaml(rootText);
  if (!p.ok || !p.doc.contents) throw new Error('openapi.yaml does not parse; cannot write the root index');
  for (const k of INDEX_KEYS) {
    if (index[k] && Object.keys(index[k]!).length) setAt(p.doc, [k], index[k]);
    else removeAt(p.doc, [k]);
  }
  return serializeDoc(p.doc, 'OpenAPI', p.header);
}
