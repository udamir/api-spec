import { isExamplesFileKind } from '../layout/kinds.ts';
/**
 * The document the lint engines see (HLD §5.2 step 6/8, DD §6.10.3): the assembled tree with example files and
 * `x-apispectree-examples` bindings materialized, serialized canonically, plus the origin index to map findings back.
 */
import { clone, getAt, isPlainObject, parsePointer, pointerOf, sha256 } from '../util/canon.ts';
import { assemble, rangeOfPointer, type Assembled, type NodeOrigin } from '../assemble/assemble.ts';
import { resolveTreeRef } from '../graph/graph.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { fastEmit } from '../yaml/fastemit.ts';
import type { Tree } from '../layout/tree.ts';
import type { Range } from '../yaml/parse.ts';

/** Key that replaces a non-internal `$ref` inside an extension value in the lint document. */
export const NEUTRALIZED_REF = 'x-apispectree-external-ref';

export interface LintDocument {
  doc: Record<string, unknown>;
  text: string;
  uri: string;
  digest: string;
  assembled: Assembled;
}

export function buildLintDocument(tree: Tree): LintDocument {
  const a = assemble(tree, { keepExampleRefs: true });
  const doc = a.doc;
  // materialize example references and schema example bindings
  const walk = (node: unknown, path: (string | number)[], inExt = false) => {
    if (Array.isArray(node)) { node.forEach((x, i) => walk(x, [...path, i], inExt)); return; }
    if (!isPlainObject(node)) return;
    // Extension values are opaque to the tree (RF-007 keeps their references as written). The engines must never
    // resolve anything outside the document, so a non-internal `$ref` inside an extension is neutralized.
    if (inExt && typeof node.$ref === 'string' && !node.$ref.startsWith('#')) {
      node[NEUTRALIZED_REF] = node.$ref;
      delete node.$ref;
    }
    for (const [k, v] of Object.entries(node)) {
      const p = [...path, k];
      const ext = inExt || k.startsWith('x-');
      if (isPlainObject(v) && typeof v.$ref === 'string' && !v.$ref.startsWith('#')) {
        const origin = a.origins.lookup(pointerOf(p));
        if (origin) {
          const src = tree.file(origin.file);
          const raw = getAt(src?.value, parsePointer(origin.pointer + '/$ref'));
          const r = typeof raw === 'string' ? resolveTreeRef(tree, origin.file, raw) : undefined;
          const target = r?.to && !r.error ? tree.file(r.to) : undefined;
          if (target && isExamplesFileKind(target.kind) && r?.fragment !== undefined && target.value !== undefined) {
            // paths layout (HLD 1.10): a pointer into the operation's examples file
            const ex = getAt(target.value, parsePointer(r.fragment));
            if (ex !== undefined) {
              node[k] = clone(ex);
              a.origins.set(pointerOf(p), { file: target.path, pointer: r.fragment, role: 'materialized' });
              continue;
            }
          }
          if (target?.kind === 'local-example' && target.value !== undefined) {
            node[k] = clone(target.value);
            a.origins.set(pointerOf(p), { file: target.path, pointer: '', role: 'materialized' });
            continue;
          }
        }
      }
      if (k === 'x-apispectree-examples' && Array.isArray(v)) {
        const origin = a.origins.lookup(pointerOf(p));
        const values: unknown[] = [];
        v.forEach((raw, i) => {
          if (typeof raw !== 'string' || !origin) return;
          const r = resolveTreeRef(tree, origin.file, raw);
          const t = r.to && !r.error ? tree.file(r.to) : undefined;
          if (t?.value !== undefined && isPlainObject(t.value)) {
            values.push(clone(t.value.value));
            a.origins.set(pointerOf([...path, 'examples', values.length - 1]), { file: t.path, pointer: '/value', role: 'materialized' });
          }
          void i;
        });
        delete node[k];
        if (values.length && !('examples' in node)) node.examples = values;
        continue;
      }
      walk(node[k], p, ext);
    }
  };
  walk(doc, []);
  // the canonical text (for the engines) is built only when asked for
  let text: string | undefined;
  let digest: string | undefined;
  const textOf = () => (text ??= fastEmit(doc, 'OpenAPI') ?? serializeValue(doc, 'OpenAPI'));
  return {
    doc, uri: `apispectree://assembled/${tree.manifest.name}.yaml`, assembled: a,
    get text() { return textOf(); },
    // the engine cache key: the document's JSON (0.2 s at 5,000 operations) instead of its canonical YAML (10 s, E-27);
    // assembly is deterministic, so equal documents give equal JSON
    get digest() { return (digest ??= sha256(`json\0${JSON.stringify(doc)}`)); },
  };
}

export interface MappedLocation { file?: string; pointer?: string; range?: Range; origin?: NodeOrigin }

/** Assembled-document pointer → tree file, pointer and range (DD §6.10.3 step 3). Unmapped → {} (state unknown). */
export function mapPointer(tree: Tree, ld: LintDocument, pointer: string): MappedLocation {
  const o = ld.assembled.origins.lookup(pointer);
  if (!o || o.role === 'generated') {
    // the generated operationId maps to the operation file itself (the folder name is the operationId)
    if (o?.role === 'generated') return { file: o.file, pointer: '', origin: o, ...(rangeOfPointer(tree, o.file, '') ? { range: rangeOfPointer(tree, o.file, '')! } : {}) };
    return {};
  }
  const range = rangeOfPointer(tree, o.file, o.pointer);
  return { file: o.file, pointer: o.pointer, origin: o, ...(range ? { range } : {}) };
}
