/**
 * Inline object extraction (HLD §3.2 step 8, reference design §8 GR-003/GR-004 and safe-extraction constraints; M-31).
 * Track A3.
 */
import { isPlainObject } from '../util/canon.ts';
import type { Obj } from './types.ts';

export interface ExtractPolicy { mode: 'off' | 'objects' | 'all'; gr003: number; gr004: number }

/** Direct property count (GR-003 metric). */
export function directProperties(s: Obj): number {
  return isPlainObject(s.properties) ? Object.keys(s.properties).length : 0;
}

/** Whether an inline Schema Object at object level `level` should be extracted under the policy. */
export function shouldExtract(s: unknown, level: number, p: ExtractPolicy): boolean {
  if (p.mode === 'off' || !isPlainObject(s) || typeof s.$ref === 'string') return false;
  if (!isPlainObject(s.properties) || Object.keys(s.properties).length === 0) return false;
  if (p.mode === 'all') return true;
  return directProperties(s) > p.gr003 || level > p.gr004;
}

/** Safe-extraction constraints that do not depend on references: resource keywords make a node non-movable. */
export function unsafeToMove(s: unknown): string | undefined {
  let bad: string | undefined;
  const walk = (v: unknown) => {
    if (bad) return;
    if (Array.isArray(v)) v.forEach(walk);
    else if (isPlainObject(v)) {
      for (const k of ['$id', '$anchor', '$dynamicAnchor', '$dynamicRef']) if (k in v) { bad = k; return; }
      Object.values(v).forEach(walk);
    }
  };
  walk(s);
  return bad;
}

/** Object level of a child (GR-004): object-valued properties, items and additionalProperties add one level. */
export function childLevel(parentLevel: number, key: string, child: unknown): number {
  const isObj = isPlainObject(child) && (child.type === 'object' || isPlainObject(child.properties));
  if (!isObj) return parentLevel;
  return key === 'properties' || key === 'items' || key === 'additionalProperties' || key === 'patternProperties' ? parentLevel + 1 : parentLevel;
}
