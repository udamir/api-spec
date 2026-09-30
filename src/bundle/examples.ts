import { isExamplesFileKind } from '../layout/kinds.ts';
import { bundle as refBundle } from 'api-ref-bundler';
import { clone, getAt, isPlainObject, parsePointer, pointerOf } from '../util/canon.ts';
import { makeFinding, type Finding } from '../report/types.ts';
import type { OriginIndex } from '../assemble/assemble.ts';
import type { Tree } from '../layout/tree.ts';
import type { RefGraph } from '../graph/graph.ts';
import { resolveRelative } from '../store/store.ts';

/**
 * HLD §4.2 step 4: the assembled document still carries the Example Object references to the operations' example
 * files (relative to the virtual root `<root>/openapi.yaml`). api-ref-bundler 0.5.1 inlines them, reading through a
 * resolver over the tree's snapshot store. The rules are empty, so nothing is hoisted into `components/examples`
 * (examples are never shared in the tree); every external target is inlined in place.
 */
export async function inlineExampleRefs(tree: Tree, doc: Record<string, unknown>, origins: OriginIndex, graphIn?: RefGraph | (() => RefGraph)): Promise<{ doc: Record<string, unknown>; findings: Finding[]; inlined: { pointer: string; file: string }[] }> {
  const rootPath = tree.repo('openapi.yaml');
  const findings: Finding[] = [];
  const inlined: { pointer: string; file: string }[] = [];
  const boundary = tree.root ? tree.root + '/' : '';
  // E-27: a direct pass inlines every plain `{ $ref }` whose target is a captured tree file (what the bundler would do,
  // TC-E07-07); api-ref-bundler, which walks the whole document, runs only when an external reference is left
  if (!preInline(tree, doc, origins, rootPath, inlined)) return { doc, findings, inlined };
  const graph = typeof graphIn === 'function' ? graphIn() : graphIn;
  const resolver = async (path: string): Promise<object> => {
    if (path === rootPath) return doc;
    // never read outside the tree boundary, and only files the snapshot captured
    if (!path.startsWith(boundary) || path.includes('..')) throw new Error(`out of boundary: ${path}`);
    const f = tree.file(path);
    if (!f || f.value === undefined) throw new Error(`missing: ${path}`);
    return clone(f.value) as object;
  };
  const errors: { message: string; path: (string | number)[] }[] = [];
  const out = await refBundle(rootPath, resolver, {
    rules: {},
    hooks: {
      onError: (message, ctx) => { errors.push({ message, path: [...ctx.path] }); },
      onRef: (ref, ctx) => {
        const file = ref.split('#')[0]!;
        if (file && file !== rootPath) inlined.push({ pointer: pointerOf(ctx.path as (string | number)[]), file });
      },
    },
  }) as Record<string, unknown>;
  for (const e of errors) {
    const pointer = pointerOf(e.path);
    const o = origins.lookup(pointer);
    const edge = graph?.edges.find((x) => o && x.from === o.file && x.pointer === `${o.pointer}/$ref`);
    findings.push(makeFinding({
      rule: 'RF-002', level: 'E', ...(o ? { file: o.file, pointer: `${o.pointer}/$ref` } : {}), template: 'unresolved-reference',
      text: `Reference cannot be resolved: ${edge?.raw ?? e.message}.`, actual: edge?.raw ?? e.message,
      related: [{ file: rootPath, pointer, role: 'bundled-at' }],
    }));
  }
  for (const i of inlined) {
    if (!errors.some((e) => pointerOf(e.path) === i.pointer)) origins.set(i.pointer, { file: i.file, pointer: '', role: 'definition' });
  }
  return { doc: isPlainObject(out) ? out : doc, findings, inlined };
}

/**
 * Inline plain external references (`{ $ref }` without siblings) to tree files in place, but only when that settles
 * every external reference of the document: when any other external reference exists (a broken one, one with
 * siblings or a fragment, one inside an extension or inside an example file), nothing is changed and the caller runs
 * api-ref-bundler exactly as before. Returns whether the bundler is still needed.
 */
function preInline(tree: Tree, doc: Record<string, unknown>, origins: OriginIndex, rootPath: string, inlined: { pointer: string; file: string }[]): boolean {
  const sites: { node: Record<string, unknown>; key: string; path: (string | number)[]; file: string; pointer?: string; value?: unknown }[] = [];
  const hasExternal = (v: unknown): boolean => {
    const st = [v];
    while (st.length) {
      const x = st.pop();
      if (Array.isArray(x)) st.push(...x);
      else if (isPlainObject(x)) for (const [k, y] of Object.entries(x)) { if (k === '$ref' && typeof y === 'string' && !y.startsWith('#')) return true; st.push(y); }
    }
    return false;
  };
  const checked = new Map<string, boolean>();
  const stack: { node: unknown; path: (string | number)[] }[] = [{ node: doc, path: [] }];
  while (stack.length) {
    const { node, path } = stack.pop()!;
    if (Array.isArray(node)) { node.forEach((x, i) => stack.push({ node: x, path: [...path, i] })); continue; }
    if (!isPlainObject(node)) continue;
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string' && !v.startsWith('#')) return true;
      if (!isPlainObject(v)) { if (Array.isArray(v)) stack.push({ node: v, path: [...path, k] }); continue; }
      const ref = v.$ref;
      if (typeof ref === 'string' && !ref.startsWith('#') && Object.keys(v).length === 1) {
        // `file#/pointer` is allowed only into an operation examples file (paths layout, HLD 1.10)
        const hash = ref.indexOf('#');
        const filePart = hash < 0 ? ref : ref.slice(0, hash);
        const frag = hash < 0 ? undefined : ref.slice(hash + 1);
        let target: string | undefined;
        try { target = resolveRelative(rootPath, filePart, tree.root); } catch { return true; }
        const f = tree.file(target);
        if (!f || f.value === undefined) return true;
        if (frag !== undefined && (!isExamplesFileKind(f.kind) || !frag.startsWith('/'))) return true;
        let ext = checked.get(f.path);
        if (ext === undefined) checked.set(f.path, (ext = hasExternal(f.value)));
        if (ext) return true;
        let val: unknown = f.value;
        if (frag !== undefined) { try { val = getAt(f.value, parsePointer(frag)); } catch { val = undefined; } if (val === undefined) return true; }
        sites.push({ node, key: k, path: [...path, k], file: f.path, ...(frag !== undefined ? { pointer: frag, value: val } : {}) });
        continue;
      }
      stack.push({ node: v, path: [...path, k] });
    }
  }
  for (const x of sites) {
    x.node[x.key] = clone(x.pointer !== undefined ? x.value : tree.file(x.file)!.value);
    const pointer = pointerOf(x.path);
    inlined.push({ pointer, file: x.file });
    origins.set(pointer, { file: x.file, pointer: x.pointer ?? '', role: 'definition' });
  }
  return false;
}
