/**
 * Version-keyed files (Datamodel-migrations design §3): a model file holds its current content under the root key
 * `v<version>.<revision>` next to its `migrations` history; references into it name the version (`#/v1.2`); endpoint
 * files keep plain content with `x-aspec-version`.
 *
 * The rest of aspec works on the plain form. `unwrapTreeFiles` turns a version-keyed tree into it (content without the
 * wrapper, references without version fragments, no `x-aspec-version`), so check, bundle, review and the equality gates
 * run unchanged; `wrapFile` does the reverse for one file.
 */
import { parse as parseYamlText } from 'yaml';
import { clone, isPlainObject } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { orderValue } from '../normalize/order.ts';
import { classifyFor, type TreeFileKind } from '../layout/tree.ts';
import { isTreePath } from '../layout/paths.ts';
import { loadManifest, withDefaults, type Manifest } from '../layout/manifest.ts';
import { refsOf, resolveRef } from '../migrate/model.ts';

export const VERSION_RE = /^v(\d+)\.(\d+)$/;
export const BASE_VERSION = 'v1.0';
export const VERSION_KEY = 'x-aspec-version';
export const HISTORY_KEY = 'migrations';

/** Files whose content is version-keyed: everything referenced by content (models and shared schemas). */
export const VERSIONED_KINDS = new Set<TreeFileKind>(['entity', 'entity-view', 'entity-fragment', 'entity-examples', 'shared-enum', 'shared-type', 'shared-error', 'shared-examples']);

/** One entry of a file's `migrations` section. */
export interface HistoryEntry { tag: string; note?: string; changes?: unknown[] }
export type History = Record<string, HistoryEntry>;

export function parseVersion(v: string): { major: number; revision: number } {
  const m = VERSION_RE.exec(v);
  if (!m) throw new Error(`not a version: ${v}`);
  return { major: Number(m[1]), revision: Number(m[2]) };
}

/** The next version: a new major version (`v<n+1>.0`) or the next revision (`v<n>.<r+1>`). */
export function nextVersion(v: string, major: boolean): string {
  const p = parseVersion(v);
  return major ? `v${p.major + 1}.0` : `v${p.major}.${p.revision + 1}`;
}

export function kindOf(rel: string, layout: Manifest['layout']): TreeFileKind { return classifyFor(rel, layout).kind; }

/** `#/v1.2` → no fragment; `#/v1.2/Exception` → `#/Exception`; anything else unchanged. */
export function stripVersionFragment(ref: string): string {
  const i = ref.indexOf('#');
  if (i < 0) return ref;
  const m = /^\/(v\d+\.\d+)(\/.*)?$/.exec(ref.slice(i + 1));
  if (!m) return ref;
  return ref.slice(0, i) + (m[2] ? `#${m[2]}` : '');
}

/** Add the target's version to a reference: `x.yaml` → `x.yaml#/v1.2`, `x.yaml#/Exception` → `x.yaml#/v1.2/Exception`. */
export function withVersionFragment(ref: string, version: string): string {
  const i = ref.indexOf('#');
  if (i < 0) return `${ref}#/${version}`;
  return `${ref.slice(0, i)}#/${version}${ref.slice(i + 1)}`;
}

function setRefAt(v: unknown, path: (string | number)[], ref: string): void {
  let cur = v as Record<string | number, unknown>;
  for (const s of path) cur = cur[s] as Record<string | number, unknown>;
  cur.$ref = ref;
}

/** Rewrite the references of a value that point to version-keyed files (`map` gets the target file and the ref). */
export function mapVersionedRefs(value: unknown, file: string, layout: Manifest['layout'], map: (target: string, ref: string) => string): unknown {
  const v = clone(value);
  for (const r of refsOf(v)) {
    const t = resolveRef(file, r.ref);
    if (!t || !VERSIONED_KINDS.has(kindOf(t.file, layout))) continue;
    const next = map(t.file, r.ref);
    if (next !== r.ref) setRefAt(v, r.path, next);
  }
  return v;
}

/** The written form of one file: version wrapper and history for model files, `x-aspec-version` for endpoints. */
export function wrapFile(rel: string, kind: TreeFileKind, content: unknown, layout: Manifest['layout'], versions: Map<string, string>, meta: { history?: History; endpointVersion?: string }): string {
  const ctx = rootContextForKind(kind);
  const withRefs = mapVersionedRefs(content, rel, layout, (target, ref) => {
    const v = versions.get(target);
    return v ? withVersionFragment(stripVersionFragment(ref), v) : ref;
  });
  if (VERSIONED_KINDS.has(kind)) {
    const v = versions.get(rel);
    if (!v) throw new Error(`no version for ${rel}`);
    return serializeValue({ [v]: orderValue(withRefs, ctx), [HISTORY_KEY]: meta.history ?? {} }, 'Opaque');
  }
  if (kind === 'operation' && meta.endpointVersion && isPlainObject(withRefs)) return serializeValue({ ...withRefs, [VERSION_KEY]: meta.endpointVersion }, ctx);
  return serializeValue(withRefs, ctx);
}

export interface Unwrapped {
  /** plain-form files (what the rest of aspec reads) */
  files: Record<string, string>;
  versions: Map<string, string>;
  histories: Map<string, History>;
  endpointVersions: Map<string, string>;
  manifest: Manifest;
}

/** Version-keyed tree files (repository paths, tree root `.`) → the plain form plus versions and histories. */
export function unwrapTreeFiles(input: Record<string, string>): Unwrapped {
  const manifestText = input['aspec.yaml'];
  if (manifestText === undefined) throw new Error('aspec.yaml not found');
  const manifest = loadManifest(manifestText).manifest ?? withDefaults({ name: 'api' });
  const layout = manifest.layout;
  if (layout.root.replace(/^\.\/?$/, '') !== '') throw new Error('version-keyed trees use layout.root: .');
  const out: Unwrapped = { files: { 'aspec.yaml': manifestText }, versions: new Map(), histories: new Map(), endpointVersions: new Map(), manifest };
  for (const [rel, text] of Object.entries(input)) {
    if (rel === 'aspec.yaml' || !isTreePath(rel, layout) || !rel.endsWith('.yaml')) continue;
    const kind = kindOf(rel, layout);
    if (kind === 'unknown' || kind === 'template-file') { out.files[rel] = text; continue; }
    let value = parseYamlText(text) as unknown;
    if (VERSIONED_KINDS.has(kind) && isPlainObject(value)) {
      const key = Object.keys(value).find((k) => VERSION_RE.test(k));
      if (key) {
        out.versions.set(rel, key);
        if (isPlainObject(value[HISTORY_KEY])) out.histories.set(rel, value[HISTORY_KEY] as History);
        value = value[key];
      }
    }
    if (kind === 'operation' && isPlainObject(value) && typeof value[VERSION_KEY] === 'string') {
      out.endpointVersions.set(rel, value[VERSION_KEY] as string);
      value = Object.fromEntries(Object.entries(value).filter(([k]) => k !== VERSION_KEY));
    }
    value = mapVersionedRefs(value, rel, layout, (_t, ref) => stripVersionFragment(ref));
    out.files[rel] = serializeValue(value, rootContextForKind(kind));
  }
  return out;
}
