/**
 * Semantic change set between two trees (EMD §13.2 step 3): changed entities (entity file or any view, fragment or
 * examples file), changed shared files, changed operations (own file, own examples), and every operation whose
 * resolved body changed. Values are compared with derived parts masked, so formatting-only edits and stamps are not
 * changes; documentation edits are.
 */
import { codePointCompare } from '../util/canon.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';
import { elementsOf } from './elements.ts';
import { diffEndpoints, maskedEndpoints, type EndpointDiff } from './endpoints.ts';

export interface ChangeSet {
  /** elements whose own content changed (present on both sides) */
  changed: string[];
  added: string[];
  removed: string[];
  endpoints: EndpointDiff;
  /** operation elements whose resolved body changed while their own files did not */
  resolvedOnly: string[];
  /** elements to stamp: changed ∪ added ∪ operations of changed or added endpoints (not removed ones) */
  stamped: string[];
  /** non-element files whose content changed (root, folder-level local schemas) */
  otherFiles: RepoPath[];
  /** endpoint key → operation element id (after side, else before side) */
  endpointElement: Map<string, string>;
}

export async function computeChangeSet(before: Tree, after: Tree, opts: { stampEndpoints?: 'resolved' | 'own-only' } = {}): Promise<ChangeSet> {
  const a = elementsOf(before);
  const b = elementsOf(after);
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const [id, e] of b.elements) {
    const x = a.elements.get(id);
    if (!x) added.push(id);
    else if (x.digest !== e.digest) changed.push(id);
  }
  for (const id of a.elements.keys()) if (!b.elements.has(id)) removed.push(id);
  const otherFiles: RepoPath[] = [];
  for (const p of new Set([...a.others.keys(), ...b.others.keys()])) if (a.others.get(p) !== b.others.get(p)) otherFiles.push(p);
  const endpoints = await diffEndpoints(before, after);
  const endpointElement = new Map<string, string>();
  const bEps = await maskedEndpoints(after);
  const aEps = await maskedEndpoints(before);
  for (const [k, e] of [...aEps, ...bEps]) if (e.operationId) endpointElement.set(k, `operation:${e.operationId}`);
  const stamped = new Set([...changed, ...added]);
  const resolvedOnly: string[] = [];
  if (opts.stampEndpoints !== 'own-only') {
    for (const k of [...endpoints.changed, ...endpoints.added]) {
      const id = endpointElement.get(k);
      if (!id || !b.elements.has(id)) continue;
      if (!stamped.has(id)) resolvedOnly.push(id);
      stamped.add(id);
    }
  }
  return {
    changed: changed.sort(codePointCompare), added: added.sort(codePointCompare), removed: removed.sort(codePointCompare), endpoints,
    resolvedOnly: [...new Set(resolvedOnly)].sort(codePointCompare), stamped: [...stamped].sort(codePointCompare), otherFiles: otherFiles.sort(codePointCompare), endpointElement,
  };
}
