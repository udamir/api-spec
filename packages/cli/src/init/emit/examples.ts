/**
 * Example placement (AD §8.4 rule 7, §5.5): every Example Object map of an endpoint moves to the plain file
 * `_examples/<operationId>.yaml` next to it, under a slot named after its position (`request:application/json`,
 * `response-404:application/json`, `parameter-query-limit`, `header-200-X-Rate`), and the endpoint references each
 * entry; the examples of a standard error response go to the model file `examples/<Model>.yaml` instead.
 */
import {
  formatPointer,
  getAtPointer,
  getProp,
  getString,
  isJsonObject,
  objectFromEntries,
  parsePointer,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { textOf } from '../plan/refs.ts';

function mediaSuffix(media: string | undefined): string {
  return media === undefined ? '' : `:${media}`;
}

function parameterSlot(operation: JsonObject, segments: readonly string[]): string {
  const parameter = getAtPointer(operation, formatPointer(segments.slice(0, 2)));
  const name = isJsonObject(parameter)
    ? `${textOf(getProp(parameter, 'in'))}-${textOf(getProp(parameter, 'name'))}`
    : String(segments[1]);
  return `parameter-${name}${mediaSuffix(segments[2] === 'content' ? segments[3] : undefined)}`;
}

function responseSlot(segments: readonly string[]): string {
  const [, status, part, name, inner, media] = segments;
  if (part === 'headers')
    return `header-${String(status)}-${String(name)}${mediaSuffix(inner === 'content' ? media : undefined)}`;
  return `response-${String(status)}${mediaSuffix(name)}`;
}

/**
 * The slot of an examples map at `pointer` (the pointer of the `examples` member) inside an Operation Object, or the
 * pointer itself for a position without a slot name.
 */
export function exampleSlot(operation: JsonObject, pointer: string): string {
  const segments = parsePointer(pointer) ?? [];
  const [head] = segments;
  if (head === 'callbacks' && segments.length > 4) {
    const callback = getAtPointer(operation, formatPointer(segments.slice(0, 4)));
    const inner = formatPointer(segments.slice(4));
    return `callback-${segments.slice(1, 4).join('-')}-${exampleSlot(isJsonObject(callback) ? callback : {}, inner)}`;
  }
  if (head === 'requestBody') return `request${mediaSuffix(segments[2])}`;
  if (head === 'responses') return responseSlot(segments);
  if (head === 'parameters') return parameterSlot(operation, segments);
  return pointer;
}

/** The model an Example Object is a standard example of (its marker), and the object without the marker. */
export function sharedExample(example: Json, marker: string): { readonly model?: string; readonly example: Json } {
  if (!isJsonObject(example)) return { example };
  const model = getString(example, marker);
  if (model === undefined) return { example };
  return { model, example: objectFromEntries(Object.entries(example).filter(([key]) => key !== marker)) };
}
