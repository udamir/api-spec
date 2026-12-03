/**
 * Identity selectors (AD §6.3 rule 3): array elements are addressed by identity, never by a position another change can
 * shift. A path segment inside an array is one of:
 * - `[in=query,name=limit]`, `[url=…]`, `[name=…]`: members of the element (`\` escapes `\`, `,` and `=` in a value);
 * - `[=value]`: a scalar set element (`required`, `enum`, `type`, operation `tags`); a string element matches its text,
 *   any other element its canonical JSON;
 * - `0`, `12`: a position (`allOf`, `oneOf`, `anyOf`, `prefixItems` and arrays without identity);
 * - `-`: the end of the array (append, for `add`).
 */
import type { Context } from '../oas/index.ts';
import { canonicalJson, getProp, isJsonObject, isString, type Json } from '../util/index.ts';

export type Selector =
  | { readonly kind: 'index'; readonly index: number }
  | { readonly kind: 'append' }
  | { readonly kind: 'fields'; readonly fields: readonly (readonly [string, string])[] }
  | { readonly kind: 'value'; readonly text: string };

/** How the elements of an array in a context are addressed. */
export type Addressing =
  | { readonly kind: 'fields'; readonly keys: readonly string[] }
  | { readonly kind: 'value' }
  | { readonly kind: 'index' };

const INDEX = /^(0|[1-9]\d*)$/;

/** Element identity members of the keyed lists (AD §6.3). */
const KEYED_LISTS: Readonly<Record<string, readonly string[]>> = {
  Parameter: ['in', 'name'],
  Server: ['url'],
  Tag: ['name'],
};

/** Addressing of the elements of an array held in `context`. */
export function addressingOf(context: Context): Addressing {
  if (context.kind === 'set' || context.kind === 'sequence') return { kind: 'value' };
  if (context.kind !== 'list' || context.of.kind !== 'object') return { kind: 'index' };
  const keys = KEYED_LISTS[context.of.type];
  return keys === undefined ? { kind: 'index' } : { kind: 'fields', keys };
}

/** Text of a scalar for selector matching: a string as it is, anything else as canonical JSON. */
export function selectorText(value: Json): string {
  return isString(value) ? value : canonicalJson(value);
}

function escapeField(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll(',', '\\,').replaceAll('=', '\\=');
}

/** Removes `\` escapes; `undefined` for a dangling `\` at the end. */
function unescapeField(text: string): string | undefined {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === '\\') {
      i++;
      if (i >= text.length) return undefined;
    }
    out += text.charAt(i);
  }
  return out;
}

/** Position of the first unescaped `=` in a field text. */
function firstEquals(text: string): number {
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === '\\') i++;
    else if (text.charAt(i) === '=') return i;
  }
  return -1;
}

function parseField(text: string): readonly [string, string] | undefined {
  const at = firstEquals(text);
  if (at <= 0) return undefined;
  const key = unescapeField(text.slice(0, at));
  const value = unescapeField(text.slice(at + 1));
  return key === undefined || value === undefined ? undefined : [key, value];
}

function parseFields(body: string): Selector | undefined {
  const pieces: string[] = [];
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body.charAt(i) === '\\') i++;
    else if (body.charAt(i) === ',') {
      pieces.push(body.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(body.slice(start));
  const fields = pieces.map(parseField);
  if (fields.some((field) => field === undefined)) return undefined;
  return { kind: 'fields', fields: fields.filter((field) => field !== undefined) };
}

/** The selector a segment inside an array stands for, or `undefined` when the segment is not a selector. */
export function parseSelector(segment: string): Selector | undefined {
  if (segment === '-') return { kind: 'append' };
  if (INDEX.test(segment)) return { kind: 'index', index: Number(segment) };
  if (!segment.startsWith('[') || !segment.endsWith(']') || segment.length < 3) return undefined;
  const body = segment.slice(1, -1);
  return body.startsWith('=') ? { kind: 'value', text: body.slice(1) } : parseFields(body);
}

/** The segment text of a selector. */
export function formatSelector(selector: Selector): string {
  if (selector.kind === 'append') return '-';
  if (selector.kind === 'index') return String(selector.index);
  if (selector.kind === 'value') return `[=${selector.text}]`;
  return `[${selector.fields.map(([key, value]) => `${escapeField(key)}=${escapeField(value)}`).join(',')}]`;
}

/** Whether an element has the identity a selector names. Positions and `-` match nothing here. */
export function matchesSelector(selector: Selector, element: Json): boolean {
  if (selector.kind === 'value') return !isJsonObject(element) && selectorText(element) === selector.text;
  if (selector.kind !== 'fields' || !isJsonObject(element)) return false;
  return selector.fields.every(([key, text]) => {
    const member = getProp(element, key);
    return member !== undefined && !isJsonObject(member) && selectorText(member) === text;
  });
}

function fieldsOf(element: Json, keys: readonly string[]): Selector | undefined {
  if (!isJsonObject(element)) return undefined;
  const ref = getProp(element, '$ref');
  if (isString(ref)) return { kind: 'fields', fields: [['$ref', ref]] };
  const fields: (readonly [string, string])[] = [];
  for (const key of keys) {
    const member = getProp(element, key);
    if (member === undefined || isJsonObject(member)) return undefined;
    fields.push([key, selectorText(member)]);
  }
  return { kind: 'fields', fields };
}

/**
 * The identity selector of the element at `index` of an array in `context`: its identity members, its value, or its
 * position. `undefined` when a keyed or valued element has no identity (a member is missing, or a set holds an object).
 */
export function selectorFor(context: Context, element: Json, index: number): Selector | undefined {
  const addressing = addressingOf(context);
  if (addressing.kind === 'index') return { kind: 'index', index };
  if (addressing.kind === 'fields') return fieldsOf(element, addressing.keys);
  return isJsonObject(element) ? undefined : { kind: 'value', text: selectorText(element) };
}
