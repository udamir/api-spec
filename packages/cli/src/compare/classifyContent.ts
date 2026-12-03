/**
 * Content of an operation (AD §16.3) with the OpenAPI 3.x rules of api-smart-diff 2.0.2: media types (mapped by
 * exact key, by media type without parameters, then one wildcard pair), media type schemas (body roots), encodings,
 * headers (case-insensitive names, `Content-Type` ignored), links and the effective `style`/`explode` of a parameter
 * or header.
 */
import { isString } from '../util/index.ts';
import { childOf, type ModelNode } from './node.ts';
import { lensOf } from './classifySchema.ts';
import { ANNOTATION, BREAKING, NON_BREAKING, loosen, tighten, type Verdict } from './classifyRules.ts';
import {
  child,
  emit,
  fields,
  isMapPair,
  keyName,
  mapPairs,
  pairedEntries,
  renamedKeys,
  schemaAt,
  type FieldHandler,
  type OperationScope,
  type PairedEntry,
  type Pair,
  type Site,
} from './classifySite.ts';
import type { ChangeClass } from './classifyTypes.ts';

const B = BREAKING;
const N = NON_BREAKING;
const A = ANNOTATION;

export function leafText(node: ModelNode | undefined, key: string): string | undefined {
  const value = childOf(node, key);
  return value?.t === 'leaf' && isString(value.value) ? value.value : undefined;
}

function isTrue(node: ModelNode | undefined): boolean {
  return node?.t === 'leaf' && node.value === true;
}

/** Locations whose default `style` is `form`; every other location (and a response header) defaults to `simple`. */
const FORM_LOCATIONS: ReadonlySet<string> = new Set(['query', 'cookie']);

/**
 * The effective `style` of a parameter or header: the explicit value, else `form` for `query` and `cookie` and `simple`
 * for `path`, `header` and a response header (OpenAPI 3.1 §4.8.12.1). A value that is not a string stays distinct.
 */
export function effectiveStyle(node: ModelNode | undefined): string {
  const style = childOf(node, 'style');
  if (style === undefined) return FORM_LOCATIONS.has(leafText(node, 'in') ?? '') ? 'form' : 'simple';
  return style.t === 'leaf' && isString(style.value) ? style.value : `#${style.hash}`;
}

/** The effective `explode`: the explicit value, else `true` for the `form` style and `false` for any other. */
export function effectiveExplode(node: ModelNode | undefined): string {
  const explode = childOf(node, 'explode');
  if (explode === undefined) return String(effectiveStyle(node) === 'form');
  return explode.t === 'leaf' && typeof explode.value === 'boolean' ? String(explode.value) : `#${explode.hash}`;
}

/** `style` or `explode` of a header or an encoding: breaking when the effective serialization changes. */
function serialization(keyword: 'style' | 'explode', effective: (node: ModelNode | undefined) => string): FieldHandler {
  return (scope, site, pair, parents) => {
    const same = effective(parents.before) === effective(parents.after);
    emit(scope, site, { keyword, pair, verdict: { class: same ? A : B, rule: 'parameter-style' } });
  };
}

/** A schema added or removed next to `content`-less data: as asd `schemaPresenceRule` (a schema constrains writers). */
function schemaPresence(site: Site, pair: Pair): Verdict {
  return { class: pair.before === undefined ? tighten(site.side) : loosen(site.side), rule: 'schema-presence' };
}

const XML_TYPES = /^(application|text)\/xml$|\+xml$/;

function isXml(mediaType: string | undefined): boolean {
  return mediaType !== undefined && XML_TYPES.test(baseType(mediaType));
}

/** The schema of a media type: a body root, in XML when the media type is. */
const mediaSchema: FieldHandler = (scope, site, pair) => {
  if (pair.before === undefined || pair.after === undefined) {
    emit(scope, site, { keyword: 'schema', pair, verdict: schemaPresence(site, pair) });
    return;
  }
  const lens = lensOf(site.side, { root: true, xml: isXml(site.context.mediaType) });
  for (const change of schemaAt(scope, { site, lens }, pair)) scope.out.push(change);
};

/** The schema of a header: a subschema read at the header's side. */
const headerSchema: FieldHandler = (scope, site, pair) => {
  if (pair.before === undefined || pair.after === undefined)
    emit(scope, site, { keyword: 'schema', pair, verdict: schemaPresence(site, pair) });
  else for (const change of schemaAt(scope, { site, lens: lensOf(site.side) }, pair)) scope.out.push(change);
};

/** A field with fixed classes for add, remove and replace (asd `fixed`). */
function fixedField(
  keyword: string,
  slots: readonly [ChangeClass, ChangeClass, ChangeClass],
  rule: string,
): FieldHandler {
  return (scope, site, pair) => {
    const slot = pair.before === undefined ? 0 : pair.after === undefined ? 1 : 2;
    emit(scope, site, { keyword, pair, verdict: { class: slots[slot], rule } });
  };
}

/** `allowReserved`: granting it is harmless, taking it away breaks. */
const allowReserved: FieldHandler = (scope, site, pair) => {
  const breaks = pair.after === undefined || (pair.before !== undefined && !isTrue(pair.after));
  emit(scope, site, { keyword: 'allowReserved', pair, verdict: { class: breaks ? B : N, rule: 'encoding' } });
};

const ENCODING: Readonly<Record<string, FieldHandler>> = {
  contentType: fixedField('contentType', [N, B, B], 'encoding'),
  headers: (scope, site, pair) => headers(scope, site, pair),
  style: serialization('style', effectiveStyle),
  explode: serialization('explode', effectiveExplode),
  allowReserved,
};

/** `encoding` (asd, the same at every side): an encoding added constrains the parts, one removed frees them. */
const encoding: FieldHandler = (scope, site, pair) => {
  if (pair.before === undefined || pair.after === undefined || !isMapPair(pair)) {
    emit(scope, site, { keyword: 'encoding', pair, verdict: { class: encodingClass(pair), rule: 'encoding' } });
    return;
  }
  for (const [name, item] of mapPairs(scope, site, pair)) {
    const at = child(site, name);
    if (item.before !== undefined && item.after !== undefined) fields(scope, at, item, ENCODING);
    else
      emit(scope, at, { keyword: 'encoding', pair: item, verdict: { class: encodingClass(item), rule: 'encoding' } });
  }
};

/** An encoding added constrains the parts (breaking), removed frees them; replaced by a value of another kind breaks. */
function encodingClass(pair: Pair): ChangeClass {
  return pair.after === undefined ? N : B;
}

const MEDIA_TYPE: Readonly<Record<string, FieldHandler>> = {
  schema: mediaSchema,
  encoding,
};

function baseType(key: string): string {
  return key.replace(/;.*$/, '').trim().toLowerCase();
}

function wildcardMatch(a: string, b: string): boolean {
  const [aType, aSub] = baseType(a).split('/');
  const [bType, bSub] = baseType(b).split('/');
  return (aType === bType || aType === '*' || bType === '*') && (aSub === bSub || aSub === '*' || bSub === '*');
}

function coversType(a: string, b: string): boolean {
  const [aType, aSub] = a.split('/');
  const [bType, bSub] = b.split('/');
  return (aType === '*' || aType === bType) && (aSub === '*' || aSub === bSub);
}

/**
 * A media type mapped to another key (asd `mediaTypeRenameClassifier`): case only is an annotation, parameters only
 * non-breaking; a wildcard narrowed to a type rejects other types a writer used, generalized to a wildcard it lets the
 * writer send types a reader does not expect.
 */
function mediaTypeRename(site: Site, from: string, to: string): Verdict {
  const rule = 'media-type';
  if (from.toLowerCase() === to.toLowerCase()) return { class: A, rule };
  const b = baseType(from);
  const a = baseType(to);
  if (b === a) return { class: N, rule };
  const out = site.side === 'out';
  if (coversType(b, a)) return { class: out ? N : B, rule };
  return { class: coversType(a, b) && !out ? N : B, rule };
}

function mediaTypeEntry(scope: OperationScope, site: Site, entry: PairedEntry): void {
  const { keys, nodes } = entry;
  const at = child(site, keyName(keys), { mediaType: keys.after ?? keyName(keys) });
  if (nodes.before === undefined || nodes.after === undefined) {
    const verdict = { class: nodes.before === undefined ? N : B, rule: 'media-type' };
    emit(scope, at, { keyword: 'media-type', pair: nodes, verdict });
    return;
  }
  const renamed = renamedKeys(keys);
  if (renamed !== undefined)
    emit(scope, at, { keyword: 'media-type', pair: {}, verdict: mediaTypeRename(site, renamed.from, renamed.to) });
  if (nodes.before.hash !== nodes.after.hash) fields(scope, at, nodes, MEDIA_TYPE);
}

/** `content` (asd, the same at every side): a media type added is non-breaking, one removed breaking. */
export const content: FieldHandler = (scope, site, pair) => {
  if (!isMapPair(pair)) {
    mapPairs(scope, site, pair);
    return;
  }
  for (const entry of pairedEntries(pair, [(a, b) => baseType(a) === baseType(b), wildcardMatch]))
    mediaTypeEntry(scope, site, entry);
};

const HEADER: Readonly<Record<string, FieldHandler>> = {
  required: (scope, site, pair) => {
    const breaks = site.side === 'in' ? isTrue(pair.after) : isTrue(pair.before) && !isTrue(pair.after);
    emit(scope, site, { keyword: 'required', pair, verdict: { class: breaks ? B : N, rule: 'body-required' } });
  },
  schema: headerSchema,
  content,
  style: serialization('style', effectiveStyle),
  explode: serialization('explode', effectiveExplode),
};

/**
 * A header added or removed (asd `headerClassifyRule`): it follows the direction of its message. A reader of a response
 * loses a removed required header; a writer of a request (callback responses, encoding parts) must send a new
 * required one.
 */
function headerPresence(site: Site, node: ModelNode, added: boolean): ChangeClass {
  const requiredHeader = isTrue(childOf(node, 'required'));
  if (site.side === 'out') return !added && requiredHeader ? B : N;
  return added && requiredHeader ? B : N;
}

function headerEntry(scope: OperationScope, site: Site, entry: PairedEntry): void {
  const { keys, nodes } = entry;
  const at = child(site, keyName(keys));
  const { before, after } = nodes;
  if (keyName(keys).toLowerCase() === 'content-type' || before === undefined || after === undefined) {
    emit(scope, at, { keyword: 'response-header', pair: nodes, verdict: headerVerdict(site, entry) });
    return;
  }
  if (renamedKeys(keys) !== undefined)
    emit(scope, at, { keyword: 'response-header', pair: {}, verdict: { class: A, rule: 'response-header' } });
  if (before.hash !== after.hash) fields(scope, at, nodes, HEADER);
}

/** A header added or removed, or a `Content-Type` header (ignored: an annotation). */
function headerVerdict(site: Site, entry: PairedEntry): Verdict {
  const { before, after } = entry.nodes;
  const node = after ?? before;
  if (keyName(entry.keys).toLowerCase() === 'content-type' || node === undefined)
    return { class: A, rule: 'response-header' };
  return { class: headerPresence(site, node, before === undefined), rule: 'response-header' };
}

/** Headers by case-insensitive name. */
export function headers(scope: OperationScope, site: Site, pair: Pair): void {
  if (!isMapPair(pair)) {
    mapPairs(scope, site, pair);
    return;
  }
  for (const entry of pairedEntries(pair, [(a, b) => a.toLowerCase() === b.toLowerCase()]))
    headerEntry(scope, site, entry);
}

const LINK: Readonly<Record<string, FieldHandler>> = {
  operationRef: fixedField('operationRef', [B, N, B], 'link'),
  operationId: fixedField('operationId', [B, N, B], 'link'),
  parameters: fixedField('parameters', [N, B, B], 'link'),
  requestBody: fixedField('requestBody', [N, B, B], 'link'),
};

/** Response `links` (asd, the same at every side): a link added is non-breaking, removed breaking. */
export const links: FieldHandler = (scope, site, pair) => {
  for (const [name, item] of mapPairs(scope, site, pair)) {
    const at = child(site, name);
    if (item.before !== undefined && item.after !== undefined) fields(scope, at, item, LINK);
    else
      emit(scope, at, {
        keyword: 'link',
        pair: item,
        verdict: { class: item.before === undefined ? N : B, rule: 'link' },
      });
  }
};
