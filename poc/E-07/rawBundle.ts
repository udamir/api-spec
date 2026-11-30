/**
 * TC-E07-07 reference: bundle the tree with api-ref-bundler alone (no aspec assembly of components), from a raw
 * virtual root whose references are rebased to the root and whose `components` list every schema and scheme file by
 * `$ref`. The result must equal aspec's assembled document (after example inlining) after canonical ordering.
 */
import { posix } from 'node:path';
import { bundle } from 'api-ref-bundler';
import { clone, isPlainObject } from '../../src/util/canon.ts';
import { rootContextForKind, walkWithContext } from '../../src/oas/context.ts';
import { resolveTreeRef } from '../../src/graph/graph.ts';
import { parseRoute, type Tree, type TreeFile } from '../../src/layout/tree.ts';

type Rule = string | Record<string, unknown> | (() => Record<string, unknown>);

/** OpenAPI 3.1 rules: schemas (with 2020-12 keywords) hoist into components/schemas; examples are inlined, never hoisted. */
export function openApi31Rules(): Record<string, unknown> {
  const schema = (): Record<string, unknown> => {
    // api-ref-bundler 1.x rewrites a string-valued reference only where a rule marks it (`refs: "string"`)
    const s: Record<string, Rule> = { '#': '/components/schemas', '/discriminator': { '/mapping': { '/*': { refs: 'string' } } } };
    for (const k of ['not', 'items', 'additionalProperties', 'if', 'then', 'else', 'contains', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']) s[`/${k}`] = () => schema();
    for (const k of ['allOf', 'oneOf', 'anyOf', 'prefixItems', 'properties', 'patternProperties', 'dependentSchemas', '$defs']) s[`/${k}`] = { '/*': () => schema() };
    return s;
  };
  const media = (): Record<string, unknown> => ({ '/*': { '/schema': schema(), '/encoding': { '/*': { '/headers': () => headers() } } } });
  const headers = (): Record<string, unknown> => ({ '/*': { '/schema': schema(), '/content': () => media() } });
  const params = { '/*': { '/schema': schema(), '/content': () => media() } };
  const pathItem = (): Record<string, unknown> => {
    const op = { '/parameters': params, '/requestBody': { '/content': () => media() }, '/responses': { '/*': { '/headers': () => headers(), '/content': () => media() } }, '/callbacks': { '/*': { '/*': () => pathItem() } } };
    const pi: Record<string, unknown> = { '/parameters': params };
    for (const m of ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']) pi[`/${m}`] = op;
    return pi;
  };
  return { '/paths': { '/*': () => pathItem() }, '/webhooks': { '/*': () => pathItem() }, '/components': { '/schemas': { '/*': schema() }, '/securitySchemes': { '/*': { '#': '/components/securitySchemes' } } } };
}

export async function rawBundle(tree: Tree): Promise<Record<string, unknown>> {
  const rootPath = tree.repo('openapi.yaml');
  const rootDir = posix.dirname(rootPath);
  const rebase = (f: TreeFile, v: unknown): unknown => {
    const out = clone(v);
    walkWithContext(out, rootContextForKind(f.kind), (node) => {
      if (!isPlainObject(node) || typeof node.$ref !== 'string') return;
      const r = resolveTreeRef(tree, f.path, node.$ref);
      if (r.to) node.$ref = './' + posix.relative(rootDir, r.to);
    });
    return out;
  };
  const root = clone(tree.rootFile!.value) as Record<string, unknown>;
  const pathInfo = (root['x-aspec-paths'] ?? {}) as Record<string, Record<string, unknown>>;
  delete root['x-aspec-paths'];
  const paths: Record<string, Record<string, unknown>> = {};
  const webhooks: Record<string, Record<string, unknown>> = {};
  for (const op of tree.operations.values()) {
    const f = tree.file(op.file!)!;
    const route = parseRoute(f.value)!;
    const v = rebase(f, f.value) as Record<string, unknown>;
    delete v['x-aspec-route'];
    delete v['x-aspec-webhook'];
    const target = route.kind === 'path' ? (paths[route.path] ??= {}) : (webhooks[route.name] ??= {});
    target[route.method.toLowerCase()] = { operationId: op.operationId, ...v };
  }
  for (const [p, info] of Object.entries(pathInfo)) paths[p] = { ...info, ...(paths[p] ?? {}) };
  root.paths = paths;
  if (Object.keys(webhooks).length) root.webhooks = webhooks;
  const schemas: Record<string, unknown> = {};
  const fileToName = new Map<string, string>();
  for (const f of tree.schemaFiles()) { schemas[f.name!] = { $ref: './' + posix.relative(rootDir, f.path) }; fileToName.set(f.path, f.name!); }
  const schemes: Record<string, unknown> = {};
  for (const [name, p] of tree.securitySchemes) schemes[name] = { $ref: './' + posix.relative(rootDir, p) };
  root.components = { schemas, securitySchemes: schemes };
  const mappings: { path: (string | number)[]; baseFile: string }[] = [];
  const resolver = async (p: string): Promise<object> => {
    if (p === rootPath) return root;
    const f = tree.file(p);
    if (!f) throw new Error(`missing ${p}`);
    return clone(f.value) as object;
  };
  const out = await bundle(rootPath, resolver, {
    rules: openApi31Rules() as never,
    hooks: {
      onCrawl: (value, ctx) => {
        if (isPlainObject(value) && isPlainObject(value.discriminator) && isPlainObject((value.discriminator as Record<string, unknown>).mapping)) {
          const st = ctx.state as unknown as { path: (string | number)[]; baseFile: string };
          mappings.push({ path: [...st.path, ...ctx.path], baseFile: st.baseFile });
        }
      },
    },
  }) as Record<string, unknown>;
  // api-ref-bundler does not rewrite discriminator mapping values (they are not $ref); map them through the hoisted names
  for (const m of mappings) {
    let node: unknown = out;
    for (const s of m.path) node = (node as Record<string, unknown>)?.[s as string];
    const mapping = (node as { discriminator?: { mapping?: Record<string, string> } })?.discriminator?.mapping;
    if (!mapping) continue;
    for (const [k, raw] of Object.entries(mapping)) {
      if (raw.startsWith('#')) continue;
      const target = posix.normalize(posix.join(posix.dirname(m.baseFile), raw));
      const name = fileToName.get(target);
      if (name) mapping[k] = `#/components/schemas/${name}`;
    }
  }
  return out;
}
