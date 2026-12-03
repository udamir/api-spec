/** Copies of JSON fixtures with one value replaced: typed through the guards, never by assertion. */
import { parsePointer, type Json, type JsonObject } from '../../src/util/index.ts';
import { object } from './json.ts';

function container(value: unknown, pointer: string): object {
  if (typeof value !== 'object' || value === null) throw new Error(`no parent at ${pointer}`);
  return value;
}

/** A deep copy of `value` with the node at `pointer` set to `replacement` (parents must exist). */
export function patched(value: Json, pointer: string, replacement: Json): JsonObject {
  const copy: unknown = JSON.parse(JSON.stringify(value));
  const segments = [...(parsePointer(pointer) ?? [])];
  const last = segments.pop();
  if (last === undefined) throw new Error(`bad pointer ${pointer}`);
  let parent: unknown = copy;
  for (const segment of segments) parent = Reflect.get(container(parent, pointer), segment);
  Reflect.set(container(parent, pointer), last, replacement);
  return object(copy);
}
