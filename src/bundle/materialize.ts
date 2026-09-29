import picomatch from 'picomatch';
import { clone, isPlainObject, pointerOf } from '../util/canon.ts';
import { TREE_ONLY_EXTENSIONS } from '../oas/tables.ts';
import { walkWithContext } from '../oas/context.ts';
import { resolveTreeRef } from '../graph/graph.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import type { OriginIndex } from '../assemble/assemble.ts';
import type { Tree } from '../layout/tree.ts';

/** Output markers are never stripped (HLD §4.2 step 7). */
export const OUTPUT_MARKERS = new Set(['x-apispectree-unchecked', 'x-apispectree-source']);

/**
 * HLD §4.2 step 5: put `x-apispectree-examples` bindings into the schema `examples` array in binding order, with
 * the `materialized` origin role, then remove every tree-only extension. Works in place on `doc`.
 */
export function materializeAndStrip(tree: Tree, doc: Record<string, unknown>, origins: OriginIndex): Finding[] {
  const findings: Finding[] = [];
  const sites: { node: Record<string, unknown>; path: (string | number)[] }[] = [];
  walkWithContext(doc, 'OpenAPI', (node, ctx, path) => {
    if (ctx === 'Schema' && isPlainObject(node) && Array.isArray(node['x-apispectree-examples'])) sites.push({ node, path });
  });
  for (const { node, path } of sites) {
    const ptr = pointerOf(path);
    const o = origins.lookup(ptr);
    const bindings = node['x-apispectree-examples'] as unknown[];
    const values: unknown[] = [];
    bindings.forEach((raw, i) => {
      if (typeof raw !== 'string' || !o) return;
      const r = resolveTreeRef(tree, o.file, raw);
      const target = r.to && !r.error ? tree.file(r.to) : undefined;
      if (!target || !isPlainObject(target.value)) {
        findings.push(makeFinding({ rule: 'RF-002', level: 'E', file: o.file, pointer: `${o.pointer}/x-apispectree-examples/${i}`, template: 'unresolved-binding', text: `Example binding cannot be resolved: ${raw}.`, actual: raw }));
        return;
      }
      const ex = target.value;
      const hasValue = Object.prototype.hasOwnProperty.call(ex, 'value');
      values.push(clone(hasValue ? ex.value : ex));
      origins.set(pointerOf([...path, 'examples', values.length - 1]), { file: target.path, pointer: hasValue ? '/value' : '', role: 'materialized' });
    });
    delete node['x-apispectree-examples'];
    if (values.length) {
      node.examples = values;
      if (o) origins.set(pointerOf([...path, 'examples']), { file: o.file, pointer: `${o.pointer}/x-apispectree-examples`, role: 'materialized' });
    }
  }
  stripKeys(doc, (k) => TREE_ONLY_EXTENSIONS.has(k));
  return findings;
}

/** Remove matching keys from every non-opaque object of the document (extension payloads are not entered). */
export function stripKeys(doc: Record<string, unknown>, match: (key: string) => boolean): number {
  let n = 0;
  walkWithContext(doc, 'OpenAPI', (node) => {
    if (!isPlainObject(node)) return;
    for (const k of Object.keys(node)) if (k.startsWith('x-') && match(k)) { delete node[k]; n++; }
  });
  return n;
}

/** `bundle.stripExtensions`: glob list of user `x-*` extensions; markers and non-extension keys are never removed. */
export function stripUserExtensions(doc: Record<string, unknown>, globs: string[]): number {
  if (!globs.length) return 0;
  const m = picomatch(globs, { dot: true });
  return stripKeys(doc, (k) => !OUTPUT_MARKERS.has(k) && m(k));
}
