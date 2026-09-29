/**
 * Identity-path helpers for first-sync differences (SP-005): a plain two-way diff by identity paths (no edit pairing)
 * and a setter used when `merge resolve --take incoming` applies one difference. Track D3.
 */
import { clone, isPlainObject } from '../../util/canon.ts';
import { childDesc, elemDesc, elementIds, eq, je, jk, kindOf, rootDesc, splitIdPath, type Desc } from '../../merge/model.ts';

export interface PathDiff { identityPath: string; current: unknown; incoming: unknown }

export function diffPaths(current: unknown, incoming: unknown, rootCtx: string): PathDiff[] {
  const out: PathDiff[] = [];
  const walk = (d: Desc, path: string, a: unknown, b: unknown): void => {
    if (eq(a, b)) return;
    if (a === undefined || b === undefined) { out.push({ identityPath: path, current: a, incoming: b }); return; }
    const ka = kindOf(d, a), kb = kindOf(d, b);
    if (ka.kind !== kb.kind || ka.ctx !== kb.ctx) { out.push({ identityPath: path, current: a, incoming: b }); return; }
    if ((ka.kind === 'map' || ka.kind === 'ordered-map') && isPlainObject(a) && isPlainObject(b)) {
      for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])]) walk(childDesc(ka.ctx, k), jk(path, k), a[k], b[k]);
      return;
    }
    if ((ka.kind === 'keyed-array' || ka.kind === 'set') && Array.isArray(a) && Array.isArray(b)) {
      const ia = elementIds(ka.ctx, d.key, a), ib = elementIds(ka.ctx, d.key, b);
      if (new Set(ia).size !== ia.length || new Set(ib).size !== ib.length) { out.push({ identityPath: path, current: a, incoming: b }); return; }
      const ma = new Map(ia.map((id, i) => [id, a[i]])), mb = new Map(ib.map((id, i) => [id, b[i]]));
      for (const id of [...new Set([...ia, ...ib])]) walk(elemDesc(ka.ctx), je(path, id), ma.get(id), mb.get(id));
      return;
    }
    out.push({ identityPath: path, current: a, incoming: b });
  };
  walk(rootDesc(rootCtx), '', current, incoming);
  return out;
}

/** Set (or remove, with `undefined`) the node at an identity path; returns a new value. */
export function setByIdPath(value: unknown, rootCtx: string, path: string, next: unknown): unknown {
  if (path === '') return clone(next);
  const root = clone(value);
  const steps = splitIdPath(path);
  let cur: unknown = root;
  let d = rootDesc(rootCtx);
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const last = i === steps.length - 1;
    const { ctx } = kindOf(d, cur);
    if ('key' in step) {
      if (!isPlainObject(cur)) throw new Error(`cannot set ${path}: parent is not a map`);
      if (last) { if (next === undefined) delete cur[step.key]; else cur[step.key] = clone(next); return root; }
      if (cur[step.key] === undefined) cur[step.key] = {};
      d = childDesc(ctx, step.key);
      cur = cur[step.key];
    } else {
      if (!Array.isArray(cur)) throw new Error(`cannot set ${path}: parent is not a sequence`);
      const ids = elementIds(ctx, d.key, cur);
      const at = ids.indexOf(step.id);
      if (last) {
        if (next === undefined) { if (at >= 0) cur.splice(at, 1); }
        else if (at >= 0) cur[at] = clone(next);
        else cur.push(clone(next));
        return root;
      }
      if (at < 0) throw new Error(`cannot set ${path}: element ${step.id} is missing`);
      d = elemDesc(ctx);
      cur = cur[at];
    }
  }
  return root;
}
