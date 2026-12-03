/**
 * Walking tree files for rules: every node with its OpenAPI context (the root index of `openapi.yaml` left out, as
 * the graph does), schema nodes, and reference-normalized values for comparing copies written in different folders.
 */
import { rootKindOf, stripRootIndex, type Tree, type TreeFile } from '../layout/index.ts';
import { ROOT_CONTEXTS, isSchemaContext, walkContexts, type ContextNode } from '../oas/index.ts';
import { resolveReference } from '../revision/index.ts';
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

function resolvedRef(from: string, ref: string): string {
  const resolved = resolveReference(from, ref);
  return resolved.ok ? `${resolved.file}#${resolved.pointer}` : ref;
}

/** A value with every `$ref` rewritten to `<repository path>#<pointer>`, so copies in different folders compare. */
export function normalizeRefs(value: Json, from: string): Json {
  if (isJsonArray(value)) return value.map((item) => normalizeRefs(item, from));
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === '$ref' && isString(item) ? resolvedRef(from, item) : normalizeRefs(item, from),
    ]),
  );
}
