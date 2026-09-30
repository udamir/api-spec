import { isExamplesFileKind } from '../layout/kinds.ts';
/**
 * Gate input from a tree: the assembled standard document with example-file references inlined (DD §6.8.1 step 2) and
 * `x-apispectree-examples` bindings materialized into schema `examples` (bundle step 5), its origin index, and a line
 * resolver for first-difference reports. Track A2.
 *
 * Scale: the assembled document is fresh, so it is edited in place (no whole-document clone; a full-copy tree such as
 * Stripe's exceeds V8's maximum string length when cloned through JSON).
 */
import { posix } from 'node:path';
import { getAt, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import { assemble, rangeOfPointer, type OriginIndex } from '../assemble/assemble.ts';
import type { Tree } from '../layout/tree.ts';

export interface CompareInput {
  doc: Record<string, unknown>;
  origins: OriginIndex;
  lineOf: (file: string, pointer: string) => number | undefined;
}

export function compareInputFromTree(tree: Tree): CompareInput {
  const a = assemble(tree);
  const doc = a.doc;
  const rootPath = tree.repo('openapi.yaml');
  const fileAt = (path: (string | number)[]) => a.origins.lookup(pointerOf(path))?.file ?? rootPath;
  // iterative walk (deep documents, no recursion limit)
  const work: { v: unknown; path: (string | number)[] }[] = [{ v: doc, path: [] }];
  while (work.length) {
    const { v, path } = work.pop()!;
    if (Array.isArray(v)) { v.forEach((x, i) => work.push({ v: x, path: [...path, i] })); continue; }
    if (!isPlainObject(v)) continue;
    const bindings = v['x-apispectree-examples'];
    if (Array.isArray(bindings)) {
      const file = fileAt(path);
      v.examples = bindings.map((r) => {
        const ex = tree.file(posix.normalize(posix.join(posix.dirname(file), String(isPlainObject(r) ? r.$ref : r))))?.value;
        return isPlainObject(ex) ? structuredClone(ex.value) : undefined;
      });
      delete v['x-apispectree-examples'];
    }
    for (const [k, c] of Object.entries(v)) {
      if (isPlainObject(c) && typeof c.$ref === 'string' && !c.$ref.startsWith('#')) {
        // `file#/pointer` into an operation examples file (paths layout, HLD 1.10)
        const hash = c.$ref.indexOf('#');
        const file = posix.normalize(posix.join(posix.dirname(rootPath), hash < 0 ? c.$ref : c.$ref.slice(0, hash)));
        const frag = hash < 0 ? undefined : c.$ref.slice(hash + 1);
        const f = tree.file(file);
        let target: unknown = f?.value;
        if (frag !== undefined) { try { target = f && isExamplesFileKind(f.kind) ? getAt(f.value, parsePointer(frag)) : undefined; } catch { target = undefined; } }
        if (target !== undefined && isPlainObject(target)) {
          const sib = Object.fromEntries(Object.entries(c).filter(([sk]) => sk !== '$ref'));
          v[k] = { ...structuredClone(target), ...sib };
          a.origins.set(pointerOf([...path, k]), { file, pointer: frag ?? '', role: 'definition' });
          continue;
        }
      }
      work.push({ v: c, path: [...path, k] });
    }
  }
  return { doc, origins: a.origins, lineOf: (file, pointer) => rangeOfPointer(tree, file, pointer)?.startLine };
}
