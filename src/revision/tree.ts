/**
 * A version-keyed tree in memory (Datamodel-migrations design §3): the plain-form state that the rest of aspec works on,
 * plus the version of every model file, its `migrations` history, and the version of every endpoint.
 */
import { codePointCompare } from '../util/canon.ts';
import { MemoryStore } from '../store/store.ts';
import { loadTree } from '../layout/tree.ts';
import { stateFromTree, type TreeState } from '../change/state.ts';
import { canonicalState } from '../migrate/workspace.ts';
import { loadManifest, withDefaults, type Manifest } from '../layout/manifest.ts';
import { BASE_VERSION, VERSIONED_KINDS, unwrapTreeFiles, wrapFile, type History } from './format.ts';

export interface RevTree {
  manifestText: string;
  layout: Manifest['layout'];
  /** plain form, canonical values */
  state: TreeState;
  versions: Map<string, string>;
  histories: Map<string, History>;
  endpointVersions: Map<string, string>;
}

/** Read a version-keyed tree from its files (repository paths). */
export async function loadRevTree(files: Record<string, string>): Promise<RevTree> {
  const u = unwrapTreeFiles(files);
  const tree = await loadTree(new MemoryStore(u.files));
  return { manifestText: files['aspec.yaml']!, layout: u.manifest.layout, state: canonicalState(stateFromTree(tree)), versions: u.versions, histories: u.histories, endpointVersions: u.endpointVersions };
}

/** Start versioning a plain tree: every model file at `v1.0` with a baseline entry, every endpoint at `v1.0`. */
export function baselineRevTree(state: TreeState, manifestText: string, note: string): RevTree {
  const layout = (loadManifest(manifestText).manifest ?? withDefaults({ name: 'api' })).layout;
  const rt: RevTree = { manifestText, layout, state, versions: new Map(), histories: new Map(), endpointVersions: new Map() };
  for (const [rel, f] of state.files) {
    if (VERSIONED_KINDS.has(f.kind)) { rt.versions.set(rel, BASE_VERSION); rt.histories.set(rel, { [BASE_VERSION]: { tag: 'BASELINE', note } }); }
    else if (f.kind === 'operation') rt.endpointVersions.set(rel, BASE_VERSION);
  }
  return rt;
}

/** The written files of a version-keyed tree (repository paths), `aspec.yaml` included. */
export function revTreeFiles(rt: RevTree): Record<string, string> {
  const out: Record<string, string> = { 'aspec.yaml': rt.manifestText };
  for (const [rel, f] of [...rt.state.files].sort((a, b) => codePointCompare(a[0], b[0]))) {
    out[rel] = wrapFile(rel, f.kind, f.value, rt.layout, rt.versions, { ...(rt.histories.has(rel) ? { history: rt.histories.get(rel)! } : {}), ...(rt.endpointVersions.has(rel) ? { endpointVersion: rt.endpointVersions.get(rel)! } : {}) });
  }
  return out;
}
