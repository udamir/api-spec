/**
 * The root index (AD §5.5, §14.4): `openapi.yaml` lists every endpoint under `paths` (webhooks under `webhooks`) as a
 * per-method `$ref` to its endpoint file, so editors and viewers that follow references open it as the API's entry
 * point. The index is derived from the endpoint files, whose `x-aspec-endpoint` stays the identity: assembly and the
 * reference graph ignore it, `check` reports drift (TR-016) and apply regenerates it.
 */
import { relativeReference } from '../revision/index.ts';
import {
  deepEqual,
  getProp,
  isJsonObject,
  objectFromEntries,
  sortCodePoint,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { ROOT_FILE } from './folders.ts';
import type { Route } from './placement.ts';

export const INDEX_KEYS = ['paths', 'webhooks'] as const;

export interface IndexedEndpoint {
  /** Repository path of the endpoint file */
  readonly file: string;
  readonly route: Route;
}

function refOf(file: string): string {
  return relativeReference(ROOT_FILE, file).replace(/^\.\//, '');
}

function group(endpoints: readonly IndexedEndpoint[], kind: Route['kind']): JsonObject | undefined {
  const byKey = new Map<string, [string, Json][]>();
  for (const { file, route } of endpoints) {
    if (route.kind !== kind) continue;
    const key = route.kind === 'path' ? route.path : route.name;
    byKey.set(key, [...(byKey.get(key) ?? []), [route.method.toLowerCase(), { $ref: refOf(file) }]]);
  }
  if (byKey.size === 0) return undefined;
  const items = sortCodePoint(byKey.entries(), ([key]) => key).map(([key, methods]): readonly [string, Json] => [
    key,
    objectFromEntries(sortCodePoint(methods, ([method]) => method)),
  ]);
  return objectFromEntries(items);
}

/** The index of a set of endpoint files: `{ paths?, webhooks? }` with `$ref`s relative to `openapi.yaml`. */
export function buildRootIndex(endpoints: readonly IndexedEndpoint[]): JsonObject {
  const paths = group(endpoints, 'path');
  const webhooks = group(endpoints, 'webhook');
  return { ...(paths === undefined ? {} : { paths }), ...(webhooks === undefined ? {} : { webhooks }) };
}

/** The index members of a root value as written. */
export function rootIndexOf(root: Json): JsonObject {
  if (!isJsonObject(root)) return {};
  return objectFromEntries(
    INDEX_KEYS.flatMap((key) => {
      const member = getProp(root, key);
      return member === undefined ? [] : [[key, member] as const];
    }),
  );
}

function withoutIndex(root: JsonObject): JsonObject {
  return objectFromEntries(Object.entries(root).filter(([key]) => !INDEX_KEYS.some((index) => index === key)));
}

/** A root value without its index: what assembly and the reference graph read. */
export function stripRootIndex(root: Json): Json {
  return isJsonObject(root) ? withoutIndex(root) : root;
}

/** The root value with its index replaced by `index`. */
export function withRootIndex(root: JsonObject, index: JsonObject): JsonObject {
  return objectFromEntries([...Object.entries(withoutIndex(root)), ...Object.entries(index)]);
}

/** Whether two indexes list the same endpoints. */
export function sameRootIndex(a: JsonObject, b: JsonObject): boolean {
  return deepEqual(a, b);
}
