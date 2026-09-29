/**
 * Structural and copy fingerprints (HLD Appendix C, DD §6.10.4).
 *
 * - structural: canonical JSON of the schema without annotation keywords (title, description, examples, $comment),
 *   without x-* extensions and comments; local references become the target's structural fingerprint, shared
 *   references the shared name; a cycle becomes a positional back-reference.
 * - copy: as structural, but a reference to a schema that belongs to a copy group becomes the group origin's path.
 * - copy+annotations: the copy form with annotation keywords kept (IS-014).
 * Schema names never take part.
 */
import { canonicalJson, isPlainObject, sha256 } from '../util/canon.ts';
import { childContext } from '../oas/context.ts';
import { resolveTreeRef } from '../graph/graph.ts';
import type { LinkGraph } from '../layout/linkGraph.ts';
import type { Tree } from '../layout/tree.ts';
import type { RepoPath } from '../store/store.ts';

export type FingerprintMode = 'structural' | 'copy' | 'copy+annotations';

const ANNOTATIONS = new Set(['title', 'description', 'examples', '$comment']);

export interface Fingerprinter {
  fingerprint(file: RepoPath, mode: FingerprintMode): string;
  /** the normalized form that is hashed (for differing-pointer reports) */
  normalized(file: RepoPath, mode: FingerprintMode): unknown;
}

export function createFingerprinter(tree: Tree, links?: LinkGraph): Fingerprinter {
  const memo = new Map<string, { form: unknown; fp: string; cyclic: boolean }>();

  const compute = (file: RepoPath, mode: FingerprintMode, stack: RepoPath[]): { form: unknown; fp: string; cyclic: boolean } => {
    const key = `${mode}\0${file}`;
    const m = memo.get(key);
    if (m) return m;
    const f = tree.file(file);
    let cyclic = false;
    const stackNext = [...stack, file];
    const refForm = (raw: string): unknown => {
      const r = resolveTreeRef(tree, file, raw);
      if (!r.to || r.error) return { $ref: `unresolved:${raw}` };
      const target = tree.file(r.to)!;
      const back = stackNext.indexOf(r.to);
      if (back >= 0) { cyclic = true; return { $ref: `back:${stackNext.length - back}` }; }
      if (target.kind !== 'local-schema') return { $ref: `shared:${target.name ?? target.rel}` };
      if (mode !== 'structural' && links?.groupOf.has(r.to)) return { $ref: `copy:${links.groupOf.get(r.to)}` };
      const sub = compute(r.to, mode, stackNext);
      if (sub.cyclic) cyclic = true;
      return { $ref: `fp:${sub.fp}` };
    };
    const norm = (v: unknown, ctx: string): unknown => {
      if (Array.isArray(v)) return v.map((x) => norm(x, ctx.startsWith('list<') ? ctx.slice(5, -1) : 'Opaque'));
      if (!isPlainObject(v)) return v;
      if (ctx !== 'Schema' && ctx !== 'Discriminator' && ctx !== 'map<Schema>' && !ctx.startsWith('map<')) return v;
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        if (k.startsWith('x-')) continue;
        if (ctx === 'Schema' && mode !== 'copy+annotations' && ANNOTATIONS.has(k)) continue;
        if (ctx === 'Schema' && k === '$ref' && typeof x === 'string') { Object.assign(out, refForm(x)); continue; }
        if (ctx === 'Discriminator' && k === 'mapping' && isPlainObject(x)) {
          const mm: Record<string, unknown> = {};
          for (const [mk, mv] of Object.entries(x)) mm[mk] = typeof mv === 'string' ? refForm(mv) : mv;
          out[k] = mm;
          continue;
        }
        const c = ctx.startsWith('map<') ? ctx.slice(4, -1) : childContext(ctx, k, x);
        out[k] = c === 'Schema' || c.startsWith('map<Schema') || c.startsWith('list<Schema') || c === 'Discriminator' ? norm(x, c) : x;
      }
      return out;
    };
    const form = f?.value === undefined ? null : norm(f.value, 'Schema');
    const res = { form, fp: sha256(canonicalJson(form)).slice(0, 16), cyclic };
    // cyclic forms depend on the entry point: memoize only acyclic ones
    if (!cyclic) memo.set(key, res);
    return res;
  };

  return {
    fingerprint: (file, mode) => compute(file, mode, []).fp,
    normalized: (file, mode) => compute(file, mode, []).form,
  };
}

/** JSON pointers where two normalized forms differ (for IS-012 reports). */
export function differingPointers(a: unknown, b: unknown, base = '', out: string[] = []): string[] {
  if (canonicalJson(a) === canonicalJson(b)) return out;
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) differingPointers(a[k], b[k], `${base}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`, out);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((x, i) => differingPointers(x, b[i], `${base}/${i}`, out));
    return out;
  }
  out.push(base);
  return out;
}
