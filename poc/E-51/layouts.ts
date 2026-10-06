/** The harness entity tree in the `folders` layout and in the `paths` layout with a root index (E-51 TC-03). */
import { posix } from 'node:path';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { expectedRootIndex, writeRootIndex } from '../../src/layout/rootIndex.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind, walkWithContext } from '../../src/oas/context.ts';
import { isPlainObject } from '../../src/util/canon.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';

type Obj = Record<string, unknown>;

/** Move operation files to `operations/<id>/operation.yaml` and `_schemas/` to `operations/<id>/schemas/`, rewriting references. */
export function foldersFiles(): Record<string, string> {
  const src = entityTreeFiles();
  const moved = new Map<string, string>();
  const opOfDir = new Map<string, string>();
  for (const p of Object.keys(src)) {
    const m = /^api\/paths\/(.+)\/([^/_][^/]*)\.yaml$/.exec(p);
    if (m) { moved.set(p, `api/operations/${m[2]}/operation.yaml`); if (!opOfDir.has(m[1]!)) opOfDir.set(m[1]!, m[2]!); }
  }
  for (const p of Object.keys(src)) {
    const m = /^api\/paths\/(.+)\/_schemas\/([^/]+)\.yaml$/.exec(p);
    if (m) {
      // the schema goes to the folder of the operation that uses it
      const user = Object.keys(src).find((q) => q.startsWith(`api/paths/${m[1]}/`) && !q.includes('/_schemas/') && src[q]!.includes(`_schemas/${m[2]}.yaml`))!;
      moved.set(p, `${posix.dirname(moved.get(user)!)}/schemas/${m[2]}.yaml`);
    }
  }
  const out: Record<string, string> = {};
  for (const [p, text] of Object.entries(src)) {
    const np = moved.get(p) ?? p;
    if (p === 'aspec.yaml') { out[p] = serializeValue({ format: 1, name: 'control-plane-api', dialect: '3.1', layout: { root: 'api' } }, 'Opaque'); continue; }
    const parsed = parseYaml(text);
    const value = toValue(parsed) as Obj;
    const kind = np.endsWith('/operation.yaml') ? 'operation' : np.includes('/schemas/') ? 'local-schema' : undefined;
    if (!kind) { out[np] = text; continue; }
    walkWithContext(value, rootContextForKind(kind), (node) => {
      if (!isPlainObject(node) || typeof node.$ref !== 'string' || node.$ref.startsWith('#')) return;
      const target = posix.normalize(posix.join(posix.dirname(p), node.$ref));
      const nt = moved.get(target) ?? target;
      let r = posix.relative(posix.dirname(np), nt);
      if (!r.startsWith('.')) r = `./${r}`;
      node.$ref = r;
    });
    out[np] = serializeValue(value, rootContextForKind(kind), {});
  }
  return out;
}

export async function foldersTree(): Promise<Tree> { return loadTree(new MemoryStore(foldersFiles())); }

/** The paths layout with `rootIndex: true` and the generated index written into openapi.yaml. */
export async function withRootIndex(): Promise<Tree> {
  const files = entityTreeFiles();
  files['aspec.yaml'] = serializeValue({ format: 1, name: 'control-plane-api', dialect: '3.1', layout: { root: 'api', style: 'paths', pathsDir: 'paths', stripPathPrefix: '/api', rootIndex: true } }, 'Opaque');
  const t = await loadTree(new MemoryStore(files));
  files['api/openapi.yaml'] = writeRootIndex(files['api/openapi.yaml']!, expectedRootIndex(t));
  return loadTree(new MemoryStore(files));
}
