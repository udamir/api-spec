/**
 * The multi-file entry document (AD §14.4, `--refs keep-files`): `openapi.yaml` without tree-only members, every
 * endpoint as a per-method `$ref` to its file and every security scheme as a `$ref` to its file, both relative to where
 * the entry is written, and the `x-aspec-paths` fields on their Path Items. Viewers follow the references into the tree
 * (model files resolve through their version fragments); no full bundle is built.
 */
import { PATH_FIELDS_KEY } from '../assemble/index.ts';
import { filesOfKind, stripRootIndex, type Tree, type TreeFile } from '../layout/index.ts';
import { getProp, isJsonObject, objectFromEntries, sortCodePoint, type Json, type JsonObject } from '../util/index.ts';
import { stripTreeOnly } from './strip.ts';

/** Maps a repository path to the reference written in the entry document. */
export type EntryTarget = (path: string) => string;

function pathItems(tree: Tree, target: EntryTarget, kind: 'path' | 'webhook'): Map<string, [string, Json][]> {
  const items = new Map<string, [string, Json][]>();
  for (const file of filesOfKind(tree, 'endpoint')) {
    if (file.route?.kind !== kind) continue;
    const key = file.route.kind === 'path' ? file.route.path : file.route.name;
    const methods = items.get(key) ?? [];
    methods.push([file.route.method.toLowerCase(), { $ref: target(file.path) }]);
    items.set(key, methods);
  }
  return items;
}

function container(items: Map<string, [string, Json][]>, fields: JsonObject): JsonObject {
  const keys = sortCodePoint(new Set([...items.keys(), ...Object.keys(fields)]));
  return objectFromEntries(
    keys.map((key) => {
      const own = getProp(fields, key);
      const methods = sortCodePoint(items.get(key) ?? [], ([method]) => method);
      return [key, objectFromEntries([...Object.entries(isJsonObject(own) ? own : {}), ...methods])];
    }),
  );
}

function schemeEntry(file: TreeFile, target: EntryTarget): [string, Json][] {
  /* v8 ignore next -- a security scheme file is a .yaml file, so it has a name */
  const name = file.name ?? file.path;
  return file.folder === 'securitySchemes' ? [[name, { $ref: target(file.path) }]] : [];
}

function schemes(tree: Tree, target: EntryTarget): JsonObject {
  return objectFromEntries(filesOfKind(tree, 'security-scheme').flatMap((file) => schemeEntry(file, target)));
}

/** The entry document of a tree. */
export function entryDocument(tree: Tree, target: EntryTarget): JsonObject {
  const rootFile = tree.files.get('openapi.yaml');
  const raw = rootFile?.parsed === true ? stripRootIndex(rootFile.value) : {};
  const root = isJsonObject(raw) ? raw : {};
  const fields = getProp(root, PATH_FIELDS_KEY);
  const webhooks = pathItems(tree, target, 'webhook');
  const securitySchemes = schemes(tree, target);
  const document: JsonObject = {
    openapi: '3.1.0',
    ...stripTreeOnly(root, []),
    paths: container(pathItems(tree, target, 'path'), isJsonObject(fields) ? fields : {}),
    ...(webhooks.size === 0 ? {} : { webhooks: container(webhooks, {}) }),
    ...(Object.keys(securitySchemes).length === 0 ? {} : { components: { securitySchemes } }),
  };
  return document;
}
