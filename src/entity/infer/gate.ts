/**
 * Migration equality gate (E-33; HLD §3.2 step 10, EMD §3.7 "compare gates unchanged"): the copy-based tree and the
 * inferred entity tree must have the same normalized effective model. Both trees are bundled with `allOf` kept and
 * normalized by the reference semantics (`normalizeDoc`: views intersected, `false` exclusions and position-filtered
 * fields dropped), property order is canonicalized (the entity fixes it, an annotation), and the v1.8 gate runs in
 * `planned` mode with the component renames of the migration as one planned `placement-migration`.
 *
 * Decided fixes (E-52) are checked separately: `decidedGate` classifies every difference and requires each to be covered by
 * a decision, and each decision to produce at least one difference.
 */
import { codePointCompare, isPlainObject } from '../../util/canon.ts';
import { runGate } from '../../compare/gates.ts';
import { buildModel } from '../../compare/model.ts';
import { classifyChanges } from '../../compare/classify.ts';
import type { Change, GateResult, PlannedChange } from '../../compare/types.ts';
import type { Tree } from '../../layout/tree.ts';
import { normalizedTreeDoc } from '../semantics/bundle.ts';

const GATE_OPTS = { exclusions: 'drop', positions: 'drop', positionScope: 'entity', sortProperties: true, stripMarkers: true, maxExpansions: 20_000 } as const;

export interface MigrationGate extends GateResult { planned: PlannedChange[]; before: Record<string, unknown>; after: Record<string, unknown> }

function schemaNames(doc: Record<string, unknown>): string[] {
  const c = isPlainObject(doc.components) && isPlainObject(doc.components.schemas) ? doc.components.schemas : {};
  return Object.keys(c).sort(codePointCompare);
}

/** Normalized documents of both trees and the gate between them. */
export async function migrationGate(copy: Tree, entity: Tree, o: { maxExpansions?: number } = {}): Promise<MigrationGate> {
  const opts = { ...GATE_OPTS, ...(o.maxExpansions !== undefined ? { maxExpansions: o.maxExpansions } : {}) };
  const before = (await normalizedTreeDoc(copy, opts)).doc;
  const after = (await normalizedTreeDoc(entity, opts)).doc;
  const bn = new Set(schemaNames(before)), an = new Set(schemaNames(after));
  const planned: PlannedChange[] = [{ type: 'placement-migration', renames: [], added: [...an].filter((n) => !bn.has(n)), removed: [...bn].filter((n) => !an.has(n)) }];
  const r = runGate({ mode: 'planned', before, after, planned });
  return { ...r, planned, before, after };
}

/** A decided change (E-52): which entity field it concerns and which kind of difference it may cause. */
export interface Decision {
  id: string;
  kind: 'annotations' | 'readOnly' | 'tighten' | 'loosen' | 'type';
  /** field name the decision covers (in every payload that carries it) */
  field: string;
}

export interface DecidedGate { ok: boolean; changes: (Change & { decision?: string })[]; uncovered: Change[]; unused: string[] }

const ANNOTATION_RULES = new Set(['annotation', 'deprecated', 'properties-order', 'enum-order', 'type-form']);

/** Every difference between the two normalized documents must be covered by a decision, and every decision used. */
export function decidedGate(before: Record<string, unknown>, after: Record<string, unknown>, decisions: Decision[]): DecidedGate {
  const changes = classifyChanges(buildModel(before), buildModel(after));
  const dec = (x: string) => x.replace(/~1/g, '/').replace(/~0/g, '~');
  /** property names on the change's identity path, innermost last */
  const fieldsOf = (c: Change) => [...c.identityPath.matchAll(/\/properties\/([^/]+)/g)].map((m) => dec(m[1]!));
  const used = new Set<string>();
  const out: (Change & { decision?: string })[] = [];
  const uncovered: Change[] = [];
  for (const c of changes) {
    const fs = fieldsOf(c);
    // a `required` element change names its field in the value, not in the path
    const inner = c.rule === 'required' ? String(c.before ?? c.after) : fs[fs.length - 1];
    // annotation decisions cover a field and everything below it; the others cover the field itself
    const d = decisions.find((x) =>
      (x.kind === 'annotations' && fs.includes(x.field) && (c.class === 'annotation' || ANNOTATION_RULES.has(c.rule ?? ''))) ||
      (x.kind === 'readOnly' && x.field === inner && (c.rule === 'readOnly' || c.rule === 'property' || c.rule === 'required')) ||
      ((x.kind === 'tighten' || x.kind === 'loosen' || x.kind === 'type') && x.field === inner));
    if (d) { used.add(d.id); out.push({ ...c, decision: d.id }); } else { uncovered.push(c); out.push(c); }
  }
  const unused = decisions.map((d) => d.id).filter((id) => !used.has(id));
  return { ok: uncovered.length === 0 && unused.length === 0, changes: out, uncovered, unused };
}
