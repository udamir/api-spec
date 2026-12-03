/**
 * Walking tree files for rules: every node with its OpenAPI context (the root index of `openapi.yaml` left out, as
 * the graph does), schema nodes, and reference-normalized values for comparing copies written in different folders.
 */
import { rootKindOf, stripRootIndex, type Tree, type TreeFile } from '../layout/index.ts';
import { ROOT_CONTEXTS, isSchemaContext, walkContexts, type ContextNode } from '../oas/index.ts';
import { resolveReference, splitVersionPointer } from '../revision/index.ts';
import { isJsonArray, isJsonObject, isString, objectFromEntries, type Json, type JsonObject } from '../util/index.ts';

/** The parsed files of a tree, in path order. */
export function parsedFiles(tree: Tree): readonly TreeFile[] {
  return [...tree.files.values()].filter((file) => file.parsed);
}

/** Every node of a file with its context, in document order (an unparsed file's value is `null`). */
export function fileNodes(file: TreeFile): readonly ContextNode[] {
  const value = file.kind === 'openapi' ? stripRootIndex(file.value) : file.value;
  return [...walkContexts(value, ROOT_CONTEXTS[rootKindOf(file.kind)])];
}

export interface SchemaNode {
  readonly file: TreeFile;
  readonly pointer: string;
  readonly value: JsonObject;
}

/** The Schema Objects of a file (boolean schemas left out). */
export function schemaNodes(file: TreeFile): readonly SchemaNode[] {
  return fileNodes(file).flatMap((node) =>
    isSchemaContext(node.context) && isJsonObject(node.value)
      ? [{ file, pointer: node.pointer, value: node.value }]
      : [],
  );
}

/** Every Schema Object of the tree. */
export function treeSchemaNodes(tree: Tree): readonly SchemaNode[] {
  return parsedFiles(tree).flatMap(schemaNodes);
}

/** A stand-in for a referenced file in comparable shapes (the content of an endpoint copy file), or `undefined`. */
export type RefAlias = (file: string) => string | undefined;

function resolvedRef(from: string, ref: string, alias?: RefAlias): string {
  const resolved = resolveReference(from, ref);
  if (!resolved.ok) return ref;
  const stand = alias?.(resolved.file);
  return stand === undefined
    ? `${resolved.file}#${resolved.pointer}`
    : `${stand}#${splitVersionPointer(resolved.pointer).rest}`;
}

/** A discriminator with its mapping values normalized like references. */
function normalizeDiscriminator(discriminator: Json, from: string, alias?: RefAlias): Json {
  if (!isJsonObject(discriminator)) return discriminator;
  const mapping = discriminator['mapping'];
  if (!isJsonObject(mapping)) return discriminator;
  const normalized = objectFromEntries(
    Object.entries(mapping).map(([key, ref]) => [key, isString(ref) ? resolvedRef(from, ref, alias) : ref]),
  );
  return { ...discriminator, mapping: normalized };
}

/**
 * A value with every `$ref` and discriminator mapping value rewritten to `<repository path>#<pointer>`, so copies in
 * different folders compare; with `alias`, a file it names is written as its stand-in (the version segment dropped).
 */
export function normalizeRefs(value: Json, from: string, alias?: RefAlias): Json {
  if (isJsonArray(value)) return value.map((item) => normalizeRefs(item, from, alias));
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([key, item]) => {
      if (key === '$ref' && isString(item)) return [key, resolvedRef(from, item, alias)];
      if (key === 'discriminator') return [key, normalizeDiscriminator(item, from, alias)];
      return [key, normalizeRefs(item, from, alias)];
    }),
  );
}
