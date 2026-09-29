/** E-09 fixture trees: one operation whose local schemas exercise allof-merge. Schema refs are written as `./Name.yaml`. */
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { assembleAndInline } from '../../src/bundle/bundle.ts';
import { materializeAndStrip } from '../../src/bundle/materialize.ts';
import { compose, type ComposeResult } from '../../src/compose/compose.ts';
import type { OriginIndex } from '../../src/assemble/assemble.ts';

export const OP = 'v1Test';
export const schemaFile = (name: string) => `api/operations/${OP}/schemas/${name}.yaml`;

export function treeFiles(schemas: Record<string, object>, root: string, shared: Record<string, object> = {}): Record<string, string> {
  const f: Record<string, string> = {
    'apispectree.yaml': serializeValue({ format: 1, name: 'test-api', dialect: '3.1' }, 'Opaque'),
    'api/openapi.yaml': serializeValue({ openapi: '3.1.0', info: { title: 'T', version: '1' } }, 'OpenAPI'),
    [`api/operations/${OP}/operation.yaml`]: serializeValue({ 'x-apispectree-route': 'GET /test', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: `./schemas/${root}.yaml` } } } } } }, 'Operation'),
  };
  for (const [n, v] of Object.entries(schemas)) f[schemaFile(n)] = serializeValue(v, 'Schema');
  for (const [n, v] of Object.entries(shared)) f[`api/shared/types/${n}.yaml`] = serializeValue(v, 'Schema');
  return f;
}

export async function treeOf(schemas: Record<string, object>, root: string, shared: Record<string, object> = {}): Promise<Tree> {
  return loadTree(new MemoryStore(treeFiles(schemas, root, shared)));
}

/** Assemble, inline, materialize, then compose (the bundle pipeline up to step 6). */
export async function composeTree(tree: Tree): Promise<ComposeResult & { input: Record<string, unknown>; inputOrigins: OriginIndex }> {
  const s = await assembleAndInline(tree);
  materializeAndStrip(tree, s.doc, s.origins);
  const input = JSON.parse(JSON.stringify(s.doc)) as Record<string, unknown>;
  const r = compose(s.doc, s.origins);
  return { ...r, input, inputOrigins: s.origins };
}

export const comp = (doc: Record<string, unknown>, name: string) => ((doc.components as Record<string, Record<string, unknown>>).schemas![name]) as Record<string, unknown>;
