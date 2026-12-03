/**
 * Output validation (AD §14.2 step 8, BD-004): the structural checks a valid tree guarantees for its bundle. OpenAPI
 * 3.1, an `info` title and version, every reference internal and resolving inside the document, no tree-only extension
 * left. The OA lint rules run in `check` on the same assembled document (AD §16.4: check lints what bundle emits).
 */
import { ROOT_CONTEXTS, walkContexts } from '../oas/index.ts';
import { getAtPointer, getProp, isJsonObject, isString, parsePointer, type JsonObject } from '../util/index.ts';
import { TREE_ONLY_PREFIX } from './strip.ts';

/** Output markers the bundle itself writes. */
export const OUTPUT_MARKERS: ReadonlySet<string> = new Set(['x-aspec-unchecked', 'x-aspec-source']);

export interface OutputProblem {
  /** A BD-004 template */
  readonly template: 'openapi-version' | 'info' | 'external-ref' | 'unresolved-ref' | 'tree-only';
  readonly pointer: string;
}

function resolves(doc: JsonObject, ref: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(ref.slice(1));
  } catch {
    return false;
  }
  return parsePointer(decoded) !== undefined && getAtPointer(doc, decoded) !== undefined;
}

function referenceProblem(doc: JsonObject, ref: string, pointer: string): OutputProblem | undefined {
  if (!ref.startsWith('#')) return { template: 'external-ref', pointer };
  return resolves(doc, ref) ? undefined : { template: 'unresolved-ref', pointer };
}

function nodeProblems(doc: JsonObject, value: JsonObject, pointer: string): OutputProblem[] {
  const ref = getProp(value, '$ref');
  const reference = isString(ref) ? referenceProblem(doc, ref, `${pointer}/$ref`) : undefined;
  const treeOnly = Object.keys(value)
    .filter((key) => key.startsWith(TREE_ONLY_PREFIX) && !OUTPUT_MARKERS.has(key))
    .map((key): OutputProblem => ({ template: 'tree-only', pointer: `${pointer}/${key}` }));
  return [...(reference === undefined ? [] : [reference]), ...treeOnly];
}

function rootProblems(doc: JsonObject): OutputProblem[] {
  const openapi = getProp(doc, 'openapi');
  const info = getProp(doc, 'info');
  const titled = isJsonObject(info) && isString(getProp(info, 'title')) && isString(getProp(info, 'version'));
  return [
    ...(isString(openapi) && /^3\.1\.\d+$/.test(openapi)
      ? []
      : [{ template: 'openapi-version', pointer: '/openapi' } as const]),
    ...(titled ? [] : [{ template: 'info', pointer: '/info' } as const]),
  ];
}

/** The BD-004 problems of an output document, in document order. */
export function validateOutput(doc: JsonObject): OutputProblem[] {
  const problems = rootProblems(doc);
  for (const node of walkContexts(doc, ROOT_CONTEXTS.openapi))
    if (node.kind !== 'opaque' && isJsonObject(node.value))
      problems.push(...nodeProblems(doc, node.value, node.pointer));
  return problems;
}
