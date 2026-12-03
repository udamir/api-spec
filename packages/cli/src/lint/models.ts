/**
 * Roles of schema files the sharing rules need: error models (in `schemas/errors/`, or used by endpoints only from
 * error responses) and recursive files (referencing themselves or in a cycle of files), AD §4.2, §4.5.
 */
import { fileCycles, type RefGraph, type UseContext } from '../graph/index.ts';
import type { Tree } from '../layout/index.ts';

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
