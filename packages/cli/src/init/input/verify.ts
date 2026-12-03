/**
 * The bundler loss check (AD §8.3 step 2): the bundled document is compared with a direct dereference of the raw input
 * files. Both sides are walked in parallel; every `$ref` is followed (a `$ref` with siblings is the target with the
 * siblings applied), pairs of positions already under comparison count as equal (so cycles terminate), and the bundle
 * may hold the hoisted components the raw entry does not. The first differing position is returned.
 */
import { posix } from 'node:path';
import { refId } from '../../compare/index.ts';
import {
  childPointer,
  deepEqual,
  getAtPointer,
  getProp,
  isJsonArray,
  isJsonObject,
  isString,
  zip,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { isRemote } from './documents.ts';

export interface Position {
  readonly doc: string;
  readonly pointer: string;
}

export interface LossSide {
  readonly documents: ReadonlyMap<string, Json>;
}

interface ObjectView {
  readonly kind: 'object';
  readonly keys: readonly string[];
  readonly child: (key: string) => Position;
}

type View =
  | { readonly kind: 'leaf'; readonly value: Json }
  | { readonly kind: 'array'; readonly items: readonly Position[] }
  | ObjectView
  | { readonly kind: 'unresolved' };

const MAX_CHAIN = 64;

function joinDocument(from: string, file: string): string {
  if (isRemote(file)) return file;
  if (isRemote(from)) return new URL(file, from).href;
  return posix.normalize(posix.join(posix.dirname(from), file));
}

function valueAt(side: LossSide, position: Position): Json | undefined {
  const doc = side.documents.get(position.doc);
  return doc === undefined ? undefined : getAtPointer(doc, position.pointer);
}

/** The position a reference names from `from`, or `undefined` when it does not resolve. */
export function resolveRef(side: LossSide, from: Position, ref: string): Position | undefined {
  const hash = ref.indexOf('#');
  const file = hash < 0 ? ref : ref.slice(0, hash);
  const pointer = hash < 0 ? '' : refId(ref.slice(hash));
  const doc = file === '' ? from.doc : joinDocument(from.doc, file);
  if (pointer === undefined) return undefined;
  const target = { doc, pointer };
  return valueAt(side, target) === undefined ? undefined : target;
}

function objectView(position: Position, keys: readonly string[]): ObjectView {
  return {
    kind: 'object',
    keys,
    child: (key) => ({ doc: position.doc, pointer: childPointer(position.pointer, key) }),
  };
}

function withSiblings(position: Position, siblings: readonly string[], target: View): View {
  const own = objectView(position, siblings);
  if (target.kind !== 'object') return own;
  const mine = new Set(siblings);
  return {
    kind: 'object',
    keys: [...new Set([...target.keys, ...siblings])],
    child: (key) => (mine.has(key) ? own.child(key) : target.child(key)),
  };
}

function arrayView(position: Position, value: readonly Json[]): View {
  return {
    kind: 'array',
    items: value.map((_, index) => ({ doc: position.doc, pointer: childPointer(position.pointer, index) })),
  };
}

/** The view of a position: references followed, siblings applied over their target. */
export function viewOf(side: LossSide, position: Position, depth = 0): View {
  const value = valueAt(side, position) ?? null;
  if (isJsonArray(value)) return arrayView(position, value);
  if (!isJsonObject(value)) return { kind: 'leaf', value };
  return objectOrReference(side, { position, value, depth });
}

function objectOrReference(
  side: LossSide,
  { position, value, depth }: { readonly position: Position; readonly value: JsonObject; readonly depth: number },
): View {
  const ref = getProp(value, '$ref');
  if (!isString(ref)) return objectView(position, Object.keys(value));
  const target = depth < MAX_CHAIN ? resolveRef(side, position, ref) : undefined;
  if (target === undefined) return { kind: 'unresolved' };
  const siblings = Object.keys(value).filter((key) => key !== '$ref');
  const targetView = viewOf(side, target, depth + 1);
  return siblings.length === 0 ? targetView : withSiblings(position, siblings, targetView);
}

/** Two leaves with equal values, or two unresolved references (the bundler keeps those as written). */
function sameLeaf(va: View, vb: View): boolean {
  if (va.kind === 'leaf' && vb.kind === 'leaf') return deepEqual(va.value, vb.value);
  return va.kind === 'unresolved' && vb.kind === 'unresolved';
}

export interface LossDifference {
  /** Position in the raw input */
  readonly raw: Position;
  /** Position in the bundled document */
  readonly bundled: Position;
}

/** Keys the bundle may add: hoisted components (and their containers) the raw entry does not have. */
export type ExtraKey = (parent: Position, key: string) => boolean;

class LossCheck {
  readonly #raw: LossSide;
  readonly #bundled: LossSide;
  readonly #extra: ExtraKey;
  readonly #seen = new Set<string>();

  constructor(raw: LossSide, bundled: LossSide, extra: ExtraKey) {
    this.#raw = raw;
    this.#bundled = bundled;
    this.#extra = extra;
  }

  compare(a: Position, b: Position): LossDifference | undefined {
    const key = `${a.doc}#${a.pointer}\u0000${b.doc}#${b.pointer}`;
    if (this.#seen.has(key)) return undefined;
    this.#seen.add(key);
    return this.#views([a, viewOf(this.#raw, a)], [b, viewOf(this.#bundled, b)]);
  }

  #views([a, va]: readonly [Position, View], [b, vb]: readonly [Position, View]): LossDifference | undefined {
    if (va.kind === 'array' && vb.kind === 'array') return this.#items([a, va.items], [b, vb.items]);
    if (va.kind === 'object' && vb.kind === 'object') return this.#members([a, va], [b, vb]);
    return sameLeaf(va, vb) ? undefined : { raw: a, bundled: b };
  }

  #items(
    [a, itemsA]: readonly [Position, readonly Position[]],
    [b, itemsB]: readonly [Position, readonly Position[]],
  ): LossDifference | undefined {
    if (itemsA.length !== itemsB.length) return { raw: a, bundled: b };
    for (const [itemA, itemB] of zip(itemsA, itemsB)) {
      const found = this.compare(itemA, itemB);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  #members(
    [a, va]: readonly [Position, ObjectView],
    [b, vb]: readonly [Position, ObjectView],
  ): LossDifference | undefined {
    const bKeys = new Set(vb.keys);
    const missing = va.keys.find((key) => !bKeys.has(key));
    if (missing !== undefined) return { raw: va.child(missing), bundled: b };
    const aKeys = new Set(va.keys);
    const extra = vb.keys.find((key) => !aKeys.has(key) && !this.#extra(b, key));
    if (extra !== undefined) return { raw: a, bundled: vb.child(extra) };
    for (const key of va.keys) {
      const found = this.compare(va.child(key), vb.child(key));
      if (found !== undefined) return found;
    }
    return undefined;
  }
}

/** The first difference between the raw input (from its entry) and the bundled document, or `undefined`. */
export function lossDifference(input: {
  readonly raw: LossSide;
  readonly entry: string;
  readonly bundled: Json;
  readonly extra: ExtraKey;
}): LossDifference | undefined {
  const bundled: LossSide = { documents: new Map([['', input.bundled]]) };
  return new LossCheck(input.raw, bundled, input.extra).compare(
    { doc: input.entry, pointer: '' },
    { doc: '', pointer: '' },
  );
}
