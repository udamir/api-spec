/**
 * Roles of schema files the sharing rules need: error models (in `schemas/errors/`, or used by endpoints only from
 * error responses), recursive files (referencing themselves or in a cycle of files), AD §4.2, §4.5, discriminator
 * mapping targets (always files, AD §5.5) and the endpoint copy files of isolated mode (AD §8.4 rule 5).
 */
import { fileCycles, reach, type RefGraph, type UseContext } from '../graph/index.ts';
import { pascalCase, type Tree, type TreeFile } from '../layout/index.ts';
import { resolveReference } from '../revision/index.ts';
import { getProp, isJsonArray, isJsonObject, isString, type Json, type JsonObject } from '../util/index.ts';
import { treeSchemaNodes } from './nodes.ts';

const ERROR_FOLDER = 'schemas/errors/';
const ERROR_STATUS = /^(?:[45]|default$)/i;

/** A use from an error response (4xx, 5xx or `default`), its headers or examples included. */
export function isErrorUse(use: UseContext): boolean {
  return use.status !== undefined && ERROR_STATUS.test(use.status) && use.direction !== 'request';
}

/** The `schemas/` files that are error models. */
export function errorModels(tree: Tree, graph: RefGraph): ReadonlySet<string> {
  const out = new Set<string>();
  for (const file of tree.files.values()) {
    if (file.folder !== 'schemas' || file.kind !== 'schema-model') continue;
    const uses = (graph.incoming.get(file.path) ?? []).filter((edge) => edge.use.endpoint !== undefined);
    if (file.path.startsWith(ERROR_FOLDER) || (uses.length > 0 && uses.every((edge) => isErrorUse(edge.use))))
      out.add(file.path);
  }
  return out;
}

/** Files that reference themselves or are part of a cycle of files. */
export function recursiveFiles(tree: Tree, graph: RefGraph): ReadonlySet<string> {
  const selfReferencing = graph.edges.flatMap((edge) => (edge.target?.file === edge.from ? [edge.from] : []));
  return new Set([...selfReferencing, ...fileCycles(tree, graph).flat()]);
}

function memberRef(member: Json): string[] {
  const ref = isJsonObject(member) ? getProp(member, '$ref') : undefined;
  return isString(ref) ? [ref] : [];
}

/** The references of a schema's `oneOf` and `anyOf` members: what a discriminator selects. */
export function selectableRefs(schema: JsonObject): readonly string[] {
  return ['oneOf', 'anyOf'].flatMap((key) => {
    const members = getProp(schema, key);
    return isJsonArray(members) ? members.flatMap(memberRef) : [];
  });
}

/** The files the `oneOf`/`anyOf` members of discriminated schemas name (an implicit mapping selects them by name). */
function discriminatedMembers(tree: Tree): string[] {
  return treeSchemaNodes(tree).flatMap((node) => {
    if (getProp(node.value, 'discriminator') === undefined) return [];
    return selectableRefs(node.value).flatMap((ref) => {
      const resolved = resolveReference(node.file.path, ref);
      return resolved.ok ? [resolved.file] : [];
    });
  });
}

/**
 * Files a discriminator selects: those its mapping names, and the `oneOf`/`anyOf` members of a discriminated schema
 * (an implicit mapping names them by their component name). Either must be a file (AD §5.5), so they are never inlined.
 */
export function mappingTargets(tree: Tree, graph: RefGraph): ReadonlySet<string> {
  const mapped = graph.edges.flatMap((edge) => (edge.kind === 'mapping' && edge.target ? [edge.target.file] : []));
  return new Set([...mapped, ...discriminatedMembers(tree)]);
}

/**
 * Isolated mode: the copy files `init` writes for one endpoint, `schemas/<Op><Name>.yaml` (AD §8.4 rule 5 for recursive
 * copies; `init` also writes them for discriminator mapping targets and targets of `$ref` siblings): a `schemas/` file
 * reached by exactly one endpoint whose name starts with that endpoint's operationId in PascalCase. File → endpoint.
 */
export function endpointCopyFiles(tree: Tree, graph: RefGraph): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [path, endpoints] of reach(tree, graph)) {
    const owner = endpoints.length === 1 ? endpoints[0] : undefined;
    if (owner !== undefined && isCopyOf(tree.files.get(path), tree.files.get(owner))) out.set(path, owner);
  }
  return out;
}

function isCopyOf(file: TreeFile | undefined, endpoint: TreeFile | undefined): boolean {
  if (file?.folder !== 'schemas' || file.name === undefined || endpoint?.name === undefined) return false;
  const prefix = pascalCase(endpoint.name);
  return file.name.length > prefix.length && file.name.startsWith(prefix);
}
