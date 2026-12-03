/**
 * Tree-only data (AD §14.2 step 6): every `x-aspec-*` member and every extension matching `bundle.stripExtensions` is
 * removed from the OpenAPI structure. Extension values and example values are data and are not entered. The output
 * markers `x-aspec-unchecked` and `x-aspec-source` are added after stripping.
 */
import { ROOT_CONTEXTS, childContext, type Context } from '../oas/index.ts';
import { globMatch } from '../report/index.ts';
import { isJsonArray, isJsonObject, objectFromEntries, type Json, type JsonObject } from '../util/index.ts';

export const TREE_ONLY_PREFIX = 'x-aspec-';

function strip(value: Json, context: Context, drop: (key: string) => boolean): Json {
  if (context.kind === 'opaque') return value;
  if (isJsonArray(value)) return value.map((item, index) => strip(item, childContext(context, index, item), drop));
  if (!isJsonObject(value)) return value;
  return objectFromEntries(
    Object.entries(value)
      .filter(([key]) => !(key.startsWith('x-') && drop(key)))
      .map(([key, item]) => [key, strip(item, childContext(context, key, item), drop)]),
  );
}

/** The document without tree-only extensions and without extensions matching one of `globs`. */
export function stripTreeOnly(doc: JsonObject, globs: readonly string[]): JsonObject {
  const drop = (key: string): boolean => key.startsWith(TREE_ONLY_PREFIX) || globs.some((glob) => globMatch(glob, key));
  const out = strip(doc, ROOT_CONTEXTS.openapi, drop);
  /* v8 ignore next -- an object stays an object */
  return isJsonObject(out) ? out : doc;
}
