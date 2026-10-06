/**
 * Paths layout (HLD 1.10, decision 51): operations are `<operationId>.yaml` files in folders named by the literal
 * segments of their path; `schemas/` and `examples/` next to them are shared by the operations of that folder.
 */
import { encodeName, decodeName } from './encode.ts';
import type { Manifest } from './manifest.ts';

export const RESERVED_TOP = new Set(['shared', 'exports', 'upstream', 'openapi.yaml']);
export const RESERVED_SUB = new Set(['_schemas', '_examples']);
export const ROOT_FOLDER = '_root';
export const WEBHOOKS_FOLDER = '_webhooks';

export type LayoutStyle = Manifest['layout']['style'];

/** Folder (tree-relative, no trailing slash) of an operation route in the paths layout. */
export function routeFolder(layout: Pick<Manifest['layout'], 'pathsDir' | 'stripPathPrefix' | 'templates'>, route: { kind: 'path'; path: string } | { kind: 'webhook'; name: string }): string {
  let segs: string[];
  if (route.kind === 'webhook') segs = [WEBHOOKS_FOLDER, route.name];
  else {
    let p = route.path;
    const strip = layout.stripPathPrefix.replace(/\/$/, '');
    if (strip && (p === strip || p.startsWith(strip + '/'))) p = p.slice(strip.length);
    segs = p.split('/').filter((s) => s !== '' && !/^\{[^}]*\}$/.test(s));
    if (!segs.length) segs = [ROOT_FOLDER];
  }
  const enc = segs.map((s, i) => {
    let e = encodeName(s, 'operationId');
    // folder names that would be read as layout folders are escaped with a leading underscore
    if (RESERVED_SUB.has(e) || (i === 0 && !layout.pathsDir && (RESERVED_TOP.has(e) || e === layout.templates))) e = `_${e}`;
    return e;
  });
  return [layout.pathsDir.replace(/\/$/, ''), ...enc].filter(Boolean).join('/');
}

/** PascalCase of a folder for copy names (`v1/core/symbols` → `V1CoreSymbols`). */
export function folderPascal(folder: string): string {
  return folder.split('/').map((s) => decodeName(s).replace(/^_/, '')).flatMap((s) => s.split(/[^A-Za-z0-9]+/)).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('') || 'Root';
}

export interface PathsClass { kind: 'operation' | 'local-schema' | 'local-example' | 'unknown'; folder: string; name?: string }

/** Classify a tree-relative path under the paths layout (after shared/, exports/, upstream/, templates and openapi.yaml are handled). */
export function classifyPaths(rel: string, pathsDir: string): PathsClass | undefined {
  const base = pathsDir.replace(/\/$/, '');
  if (base && !(rel.startsWith(base + '/'))) return undefined;
  const segs = rel.split('/');
  const file = segs[segs.length - 1]!;
  if (!file.endsWith('.yaml')) return { kind: 'unknown', folder: segs.slice(0, -1).join('/') };
  const parent = segs[segs.length - 2];
  // `_examples` (not `examples`): the folder must not read like a path segment (decision 52)
  if (parent === '_schemas' || parent === '_examples') {
    const folder = segs.slice(0, -2).join('/');
    return { kind: parent === '_schemas' ? 'local-schema' : 'local-example', folder, name: file.slice(0, -5) };
  }
  return { kind: 'operation', folder: segs.slice(0, -1).join('/'), name: file.slice(0, -5) };
}

/**
 * Whether a tree-relative path belongs to the tree. With a tree root below the repository (`api/`), every file under it
 * does. With the root at the manifest's folder (`layout.root: .`, paths layout), only the API-wide files and the paths
 * folder do, so unrelated repository files (README, package.json, …) are not tree files.
 */
export function isTreePath(rel: string, layout: Pick<Manifest['layout'], 'root' | 'style' | 'pathsDir' | 'templates'>): boolean {
  const root = layout.root.replace(/^\.\/?$/, '').replace(/\/$/, '');
  if (root !== '') return true;
  if (rel === 'openapi.yaml') return true;
  for (const d of ['shared', 'exports', 'upstream', 'model', layout.templates]) if (rel.startsWith(`${d}/`)) return true;
  const pd = layout.pathsDir.replace(/\/$/, '');
  return layout.style === 'paths' && pd !== '' && rel.startsWith(`${pd}/`);
}
