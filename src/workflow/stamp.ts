/**
 * Stamping (EMD §13.2 steps 5 and 6): every changed element gets `revision = revision on T + 1` and
 * `changes[revision] = ticket`; every other element gets the target's block back (so a repeated `prepare`, or one
 * after the target moved, recomputes the same stamps from the current target); `uses` is recomputed from the entity
 * revisions each operation resolves through.
 */
import { codePointCompare } from '../util/canon.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';
import { changeConfig, type ChangeConfig } from './config.ts';
import { elementsOf, expectedUses } from './elements.ts';
import { readRev, sameBlock, setRevText, stampPart, trimHistory, type RevBlock } from './rev.ts';
import type { ChangeSet } from './changeset.ts';

export interface StampEntry { element: string; file: RepoPath; revision: number; ticket: string }

export interface StampPlan {
  /** new texts of stamp files whose block changes (relative to the `merged` tree's texts) */
  writes: Map<RepoPath, string>;
  /** desired block per element id */
  blocks: Map<string, RevBlock | undefined>;
  stamped: StampEntry[];
  /** stamp files whose block changed only in `uses` */
  usesOnly: RepoPath[];
}

export interface StampInput {
  /** the tree to stamp (API content as it will land) */
  merged: Tree;
  /** the target tip (undefined: no target, every element starts from revision 0) */
  target?: Tree;
  changeSet: ChangeSet;
  ticket: string;
  config?: Partial<ChangeConfig>;
}

export function planStamps(i: StampInput): StampPlan {
  const cfg = changeConfig(i.config);
  const m = elementsOf(i.merged);
  const t = i.target ? elementsOf(i.target) : undefined;
  const stamped = new Set(i.changeSet.stamped);
  const blocks = new Map<string, RevBlock | undefined>();
  const out: StampEntry[] = [];
  // revision and changes
  for (const [id, e] of m.elements) {
    const tb = t?.elements.get(id)?.block;
    if (stamped.has(id)) {
      const revision = (tb?.revision ?? 0) + 1;
      const changes = trimHistory({ ...(tb?.changes ?? {}), [String(revision)]: i.ticket }, cfg.historyLimit);
      blocks.set(id, { revision, changes });
      if (e.stampFile) out.push({ element: id, file: e.stampFile, revision, ticket: i.ticket });
    } else {
      const base = t?.elements.has(id) ? tb : e.block;
      blocks.set(id, stampPart(base));
    }
  }
  const revisionOf = (entity: string) => blocks.get(`entity:${entity}`)?.revision ?? 0;
  // uses
  for (const [id, e] of m.elements) {
    if (e.kind !== 'operation' || !e.stampFile) continue;
    const b = blocks.get(id) ?? { revision: 0, changes: {} };
    let uses: Record<string, number> | undefined;
    if (cfg.usesIn === 'every-operation' || stamped.has(id)) uses = expectedUses(i.merged, e.stampFile, revisionOf);
    else uses = (t?.elements.has(id) ? t.elements.get(id)!.block?.uses : e.block?.uses) ?? undefined;
    const nb: RevBlock = { revision: b.revision, changes: b.changes, ...(uses && Object.keys(uses).length ? { uses } : {}) };
    blocks.set(id, nb.revision || Object.keys(nb.changes).length || nb.uses ? nb : undefined);
  }
  // texts
  const writes = new Map<RepoPath, string>();
  const usesOnly: RepoPath[] = [];
  for (const [id, e] of m.elements) {
    if (!e.stampFile) continue;
    const f = i.merged.file(e.stampFile)!;
    const want = blocks.get(id);
    const cur = readRev(f.value);
    const te = t?.elements.get(id);
    const tf = te?.stampFile === e.stampFile ? i.target!.file(e.stampFile) : undefined;
    // untouched element: take the target's bytes, so the branch does not differ from the target in this file
    if (tf && te!.digest === e.digest && sameBlock(readRev(tf.value), want)) {
      if (tf.text !== f.text) writes.set(e.stampFile, tf.text);
      continue;
    }
    const ref = t?.elements.has(id) ? te!.block : e.block;
    if (!stamped.has(id) && !sameBlock(ref, want) && sameBlock(stampPart(ref), stampPart(want))) usesOnly.push(e.stampFile);
    if (sameBlock(cur, want)) continue;
    writes.set(e.stampFile, setRevText(f.text, f.kind, want, f.value));
  }
  return { writes, blocks, stamped: out.sort((a, b) => codePointCompare(a.element, b.element)), usesOnly: usesOnly.sort(codePointCompare) };
}
