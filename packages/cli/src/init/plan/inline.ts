/**
 * Rule 7 of the placement (AD §8.4): non-schema components (parameters, request bodies, responses, headers, examples,
 * links, callbacks, path items) are inlined into every endpoint that uses them; the siblings of the Reference Object win
 * (`summary`, `description`), and an inlined response carries `x-aspec-response: <Name>`. Schema positions are left
 * alone: schema references are placed by the mode rules. The components each endpoint used are recorded, so unused ones
 * can be reported (IT-001) or dropped (`--drop-unused`).
 */
import { childContext, isSchemaContext, object, type Context } from '../../oas/index.ts';
import {
  childPointer,
  formatPointer,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  parsePointer,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { internalPointer, nodeAt, refOf, siblingsOf } from './refs.ts';

export const RESPONSE_MARKER = 'x-aspec-response';

export interface InlineResult {
  readonly value: JsonObject;
  /** Component pointers (`/components/<kind>/<name>`) the value used */
  readonly used: ReadonlySet<string>;
  /** Internal references that do not resolve, by pointer of the referring node in the value */
  readonly broken: readonly { readonly pointer: string; readonly ref: string }[];
}

const MAX_CHAIN = 32;

function componentKey(pointer: string): string | undefined {
  const segments = parsePointer(pointer);
  if (segments?.[0] !== 'components' || segments.length < 3) return undefined;
  return formatPointer(segments.slice(0, 3));
}

/** `x-aspec-response: <Name>` for a reference to `#/components/responses/<Name>`. */
function responseMarker(pointer: string): JsonObject {
  const segments = parsePointer(pointer);
  const name =
    segments?.length === 3 && segments[0] === 'components' && segments[1] === 'responses' ? segments[2] : undefined;
  return name === undefined ? {} : { [RESPONSE_MARKER]: name };
}

/** The context of a child before Reference Objects are recognised (the type the referenced node has). */
function rawContext(parent: Context, key: string | number): Context {
  return childContext(parent, key, {});
}

class Inliner {
  readonly used = new Set<string>();
  readonly broken: { pointer: string; ref: string }[] = [];
  readonly #doc: JsonObject;

  constructor(doc: JsonObject) {
    this.#doc = doc;
  }

  node(value: Json, context: Context, at: { readonly pointer: string; readonly chain: number }): Json {
    if (isSchemaContext(context) || context.kind === 'opaque') return value;
    if (isJsonArray(value))
      return value.map((item, index) =>
        this.node(item, rawContext(context, index), { pointer: childPointer(at.pointer, index), chain: at.chain }),
      );
    if (!isJsonObject(value)) return value;
    const ref = refOf(value);
    if (ref !== undefined) return this.#reference(value, ref, context, at);
    return objectFromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        this.node(item, rawContext(context, key), { pointer: childPointer(at.pointer, key), chain: at.chain }),
      ]),
    );
  }

  #reference(
    value: JsonObject,
    ref: string,
    context: Context,
    at: { readonly pointer: string; readonly chain: number },
  ): Json {
    const pointer = internalPointer(ref) ?? '';
    const target = pointer === '' || at.chain >= MAX_CHAIN ? undefined : nodeAt(this.#doc, pointer);
    if (target === undefined) {
      this.broken.push({ pointer: at.pointer, ref });
      return value;
    }
    const key = componentKey(pointer);
    if (key !== undefined) this.used.add(key);
    const resolved = this.node(target, context, { pointer: at.pointer, chain: at.chain + 1 });
    return isJsonObject(resolved) ? { ...responseMarker(pointer), ...resolved, ...siblingsOf(value) } : resolved;
  }
}

/** Inlines every non-schema reference of a value of type `type` (an Operation, by default). */
export function inlineComponents(
  doc: JsonObject,
  value: JsonObject,
  type: 'Operation' | 'PathItem' = 'Operation',
): InlineResult {
  const inliner = new Inliner(doc);
  const result = inliner.node(value, object(type), { pointer: '', chain: 0 });
  return { value: isJsonObject(result) ? result : value, used: inliner.used, broken: inliner.broken };
}
