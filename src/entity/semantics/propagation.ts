/**
 * Field propagation (EMD §3.3 gap, E-38 TC-01): a field added to an entity appears in every open view that does not
 * exclude it. `fieldReach` lists, for every new entity field, the views it reaches and the views that block it (a `false`
 * exclusion or a closed view). `propagationDecisions` is the check of remedy B: every open view reached by a new field must
 * state a decision, either `false` (exclude) or the field listed in its override member (include, e.g. `field: {}`).
 * Track W's ME rule can wrap it (proposed ME-013 "new entity field reaches view without a decision").
 */
import { codePointCompare } from '../../util/canon.ts';
import type { EntityIndex } from '../model.ts';
import type { RepoPath } from '../../store/store.ts';

export interface FieldReach {
  entity: string;
  field: string;
  /** views (component names) whose normalized schema now contains the field */
  reaches: string[];
  /** views that keep it out, and how */
  blocked: { view: string; how: 'excluded' | 'closed' }[];
}

export interface PropagationDecision {
  rule: 'ME-013';
  entity: string;
  field: string;
  view: string;
  file: RepoPath;
  /** `undecided` when the view neither excludes nor lists the field */
  state: 'undecided' | 'included' | 'excluded' | 'closed';
}

/** New entity fields (present in `after`, absent in `before`) and the views they reach in `after`. */
export function fieldReach(before: EntityIndex, after: EntityIndex): FieldReach[] {
  const out: FieldReach[] = [];
  for (const [name, e] of [...after.entities].sort((x, y) => codePointCompare(x[0], y[0]))) {
    const old = before.entities.get(name);
    const added = Object.keys(e.fields).filter((f) => !old || !(f in old.fields)).sort(codePointCompare);
    for (const field of added) {
      const reaches: string[] = [];
      const blocked: FieldReach['blocked'] = [];
      for (const v of [...e.views.values()].sort((x, y) => codePointCompare(x.name, y.name))) {
        if (v.excluded.includes(field)) blocked.push({ view: v.name, how: 'excluded' });
        else if (v.closed && !(field in v.tightened)) blocked.push({ view: v.name, how: 'closed' });
        else reaches.push(v.name);
      }
      out.push({ entity: name, field, reaches, blocked });
    }
  }
  return out;
}

/** Remedy B: one decision record per (new field, view); `undecided` ones are the findings. */
export function propagationDecisions(before: EntityIndex, after: EntityIndex): PropagationDecision[] {
  const out: PropagationDecision[] = [];
  for (const r of fieldReach(before, after)) {
    const e = after.entities.get(r.entity)!;
    for (const v of [...e.views.values()].sort((x, y) => codePointCompare(x.name, y.name))) {
      const state: PropagationDecision['state'] = v.excluded.includes(r.field) ? 'excluded' : r.field in v.tightened ? 'included' : v.closed ? 'closed' : 'undecided';
      out.push({ rule: 'ME-013', entity: r.entity, field: r.field, view: v.name, file: v.file, state });
    }
  }
  return out;
}
