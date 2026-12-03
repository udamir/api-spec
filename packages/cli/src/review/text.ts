/**
 * A classified change in API context (AD §13.1 section 6, §16.6): "response 200 → items[] → status: enum value archived
 * added (breaking)". The place is a list of parts, each a CLI word and/or an API value, so the Markdown renderer can
 * put every API value in a code span; `text` is the same sentence as plain text for the JSON report.
 */
import type { ChangeAction, ChangeClass, ClassifiedChange } from '../compare/index.ts';
import { parseSelector } from '../paths/index.ts';
import { isJsonPrimitive, optional, parsePointer, type Json } from '../util/index.ts';
import type { ApiChange, Part } from './types.ts';

/** The class as AD §13.1 names it: annotations are "documentation". */
export function classLabel(value: ChangeClass | 'none'): string {
  return value === 'annotation' ? 'documentation' : value;
}

const VERBS: Readonly<Record<ChangeAction, string>> = {
  add: 'added',
  remove: 'removed',
  replace: 'changed',
  reorder: 'reordered',
};

/** Words of keyword segments followed by a value selector (`enum/[=archived]` → enum value `archived`). */
const SET_WORDS: readonly string[] = ['enum value', 'required', 'type'];

interface Reader {
  readonly segments: readonly string[];
  index: number;
  readonly parts: Part[];
}

function next(reader: Reader): string | undefined {
  const segment = reader.segments[reader.index];
  reader.index += 1;
  return segment;
}

function parameterPart(segment: string | undefined): Part {
  const selector = segment === undefined ? undefined : parseSelector(segment);
  if (selector?.kind !== 'fields') return { word: 'parameter', ...optional('value', segment) };
  const fields = new Map(selector.fields);
  return { word: `${fields.get('in') ?? ''} parameter`.trim(), ...optional('value', fields.get('name')) };
}

function setPart(keyword: string, word: string, segment: string | undefined): Part {
  const selector = segment === undefined ? undefined : parseSelector(segment);
  return selector?.kind === 'value' ? { word, value: selector.text } : { value: keyword };
}

/** `items` appends `[]` to the part before it (`items[]`). */
function items(reader: Reader): void {
  const last = reader.parts.at(-1);
  if (last?.value === undefined) reader.parts.push({ word: '[]' });
  else reader.parts[reader.parts.length - 1] = { ...last, value: `${last.value}[]` };
}

function named(word?: string): (reader: Reader) => void {
  return (reader) => {
    reader.parts.push({ ...optional('word', word), ...optional('value', next(reader)) });
  };
}

function set(keyword: string, word: string): (reader: Reader) => void {
  return (reader) => {
    reader.parts.push(setPart(keyword, word, next(reader)));
  };
}

const HANDLERS: Readonly<Record<string, (reader: Reader) => void>> = {
  schema: () => undefined,
  content: (reader) => void next(reader),
  requestBody: (reader) => void reader.parts.push({ word: 'request' }),
  parameters: (reader) => void reader.parts.push(parameterPart(next(reader))),
  items,
  properties: named(),
  responses: named('response'),
  headers: named('header'),
  callbacks: named('callback'),
  examples: named('example'),
  links: named('link'),
  enum: set('enum', 'enum value'),
  required: set('required', 'required'),
  type: set('type', 'type'),
};

/** The place of a change: the parts of its pointer (relative to an endpoint or a schema). */
export function placeOf(pointer: string): Part[] {
  const reader: Reader = { segments: parsePointer(pointer) ?? [], index: 0, parts: [] };
  for (let segment = next(reader); segment !== undefined; segment = next(reader)) {
    const handler = Object.hasOwn(HANDLERS, segment) ? HANDLERS[segment] : undefined;
    if (handler === undefined) reader.parts.push({ value: segment });
    else handler(reader);
  }
  return reader.parts.length === 0 ? [{ word: 'endpoint' }] : reader.parts;
}

/** The plain text of a part. */
export function partText(part: Part): string {
  return [part.word, part.value].filter((item) => item !== undefined).join(' ');
}

function scalar(value: Json | undefined): boolean {
  return value === undefined || isJsonPrimitive(value);
}

/** Whether a replaced value pair is shown inline: both scalars. */
export function inlineValues(change: { readonly action: string; readonly before?: Json; readonly after?: Json }) {
  if (change.action !== 'replace' || !scalar(change.before) || !scalar(change.after)) return undefined;
  return { before: change.before ?? null, after: change.after ?? null };
}

function valueText(value: Json): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function isSetPart(part: Part | undefined): boolean {
  return part?.word !== undefined && part.value !== undefined && SET_WORDS.includes(part.word);
}

/** Splits a trailing set member off the place as the change's subject (`enum value archived`). */
function split(parts: readonly Part[]): { place: readonly Part[]; subject?: Part } {
  const last = parts.at(-1);
  if (parts.length < 2 || !isSetPart(last)) return { place: parts };
  return { place: parts.slice(0, -1), ...optional('subject', last) };
}

/** The API change record of a classified change; whole-endpoint values are left out (they are the endpoint). */
export function apiChange(change: ClassifiedChange): ApiChange {
  const { place, subject } = split(placeOf(change.pointer));
  const verb = VERBS[change.action];
  const values = inlineValues(change);
  const shown = values === undefined ? '' : ` from ${valueText(values.before)} to ${valueText(values.after)}`;
  const what = subject === undefined ? '' : `${partText(subject)} `;
  const whole = change.pointer === '';
  return {
    text: `${place.map(partText).join(' → ')}: ${what}${verb}${shown} (${classLabel(change.class)})`,
    place,
    ...optional('subject', subject),
    verb,
    class: change.class,
    action: change.action,
    keyword: change.keyword,
    rule: change.rule,
    pointer: change.pointer,
    ...(whole ? {} : optional('before', change.before)),
    ...(whole ? {} : optional('after', change.after)),
  };
}
