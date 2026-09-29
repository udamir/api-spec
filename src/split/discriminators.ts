/**
 * Discriminators before renaming (HLD §3.2 step 6, DD §6.13.4 step 5, M-28). Track A3.
 *
 * Every discriminator whose `mapping` is missing or incomplete gets explicit entries before any schema is renamed:
 * each implicit value (the original component name of a `oneOf`/`anyOf` member, or of a schema that references the
 * parent through `allOf`) maps to that member. Bare-name mapping values are normalized to references.
 */
import { codePointCompare, escapePointer, isPlainObject } from '../util/canon.ts';
import { componentRef, componentRefName, visitCtx } from './walk.ts';
import type { Obj } from './types.ts';

export interface MappingChange { owner: string; added: Record<string, string>; normalized: string[] }

function normalizeValue(v: string): string {
  if (v.startsWith('#') || v.includes('/') || /\.(ya?ml|json)$/.test(v)) return v;
  return componentRef(v);
}

/** Make every discriminator mapping explicit, in place. Returns the changes (for the report). */
export function makeMappingsExplicit(doc: Obj): MappingChange[] {
  const changes: MappingChange[] = [];
  const schemas = isPlainObject(doc.components) && isPlainObject((doc.components as Obj).schemas) ? (doc.components as Obj).schemas as Obj : {};
  // allOf children per parent component
  const children = new Map<string, string[]>();
  for (const [name, s] of Object.entries(schemas)) {
    if (!isPlainObject(s) || !Array.isArray(s.allOf)) continue;
    for (const m of s.allOf) {
      const p = isPlainObject(m) && typeof m.$ref === 'string' ? componentRefName(m.$ref) : undefined;
      if (p !== undefined) children.set(p, [...(children.get(p) ?? []), name]);
    }
  }
  visitCtx(doc, 'OpenAPI', (node, ctx, path) => {
    if (ctx !== 'Schema' || !isPlainObject(node) || !isPlainObject(node.discriminator)) return;
    const d = node.discriminator as Obj;
    if (typeof d.propertyName !== 'string') return;
    const mapping: Record<string, unknown> = isPlainObject(d.mapping) ? { ...d.mapping } : {};
    const normalized: string[] = [];
    for (const [k, v] of Object.entries(mapping)) if (typeof v === 'string' && normalizeValue(v) !== v) { mapping[k] = normalizeValue(v); normalized.push(k); }
    const targets = new Set(Object.values(mapping).filter((v): v is string => typeof v === 'string'));
    const added: Record<string, string> = {};
    const add = (name: string) => {
      const ref = componentRef(name);
      if (targets.has(ref) || name in mapping) return;
      mapping[name] = ref;
      added[name] = ref;
      targets.add(ref);
    };
    const members = [...(Array.isArray(node.oneOf) ? node.oneOf : []), ...(Array.isArray(node.anyOf) ? node.anyOf : [])];
    for (const m of members) {
      const n = isPlainObject(m) && typeof m.$ref === 'string' ? componentRefName(m.$ref) : undefined;
      if (n !== undefined) add(n);
    }
    if (!members.length && path.length === 3 && path[0] === 'components' && path[1] === 'schemas') {
      for (const c of (children.get(String(path[2])) ?? []).sort(codePointCompare)) add(c);
    }
    if (Object.keys(added).length || normalized.length) {
      d.mapping = mapping;
      changes.push({ owner: '/' + path.map((p) => escapePointer(p)).join('/'), added, normalized });
    }
  });
  return changes;
}

/** Discriminator value sets of a document (explicit plus implicit values), for before/after checks. */
export function discriminatorValues(doc: Obj): { owner: string; propertyName: string; values: Record<string, string> }[] {
  const out: { owner: string; propertyName: string; values: Record<string, string> }[] = [];
  visitCtx(doc, 'OpenAPI', (node, ctx, path) => {
    if (ctx !== 'Schema' || !isPlainObject(node) || !isPlainObject(node.discriminator)) return;
    const d = node.discriminator as Obj;
    const values: Record<string, string> = {};
    if (isPlainObject(d.mapping)) for (const [k, v] of Object.entries(d.mapping)) if (typeof v === 'string') values[k] = normalizeValue(v);
    const targets = new Set(Object.values(values));
    for (const m of [...(Array.isArray(node.oneOf) ? node.oneOf : []), ...(Array.isArray(node.anyOf) ? node.anyOf : [])]) {
      const n = isPlainObject(m) && typeof m.$ref === 'string' ? componentRefName(m.$ref) : undefined;
      if (n !== undefined && !targets.has(componentRef(n)) && !(n in values)) values[n] = componentRef(n);
    }
    out.push({ owner: '/' + path.map((p) => escapePointer(p)).join('/'), propertyName: String(d.propertyName), values });
  });
  return out;
}
