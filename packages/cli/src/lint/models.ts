/**
 * Roles of schema files the sharing rules need: error models (in `schemas/errors/`, or used by endpoints only from
 * error responses), recursive files (referencing themselves or in a cycle of files), AD §4.2, §4.5, discriminator
 * mapping targets (always files, AD §5.5) and the endpoint copy files of isolated mode (AD §8.4 rule 5).
 */
import { fileCycles, reach, type RefGraph, type UseContext } from '../graph/index.ts';
import { pascalCase, type Tree, type TreeFile } from '../layout/index.ts';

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

/** Files a discriminator mapping names: a mapping value must name a file (AD §5.5), so they are never inlined. */
export function mappingTargets(graph: RefGraph): ReadonlySet<string> {
  return new Set(graph.edges.flatMap((edge) => (edge.kind === 'mapping' && edge.target ? [edge.target.file] : [])));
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
