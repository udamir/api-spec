/**
 * OpenAPI 3.0 → 3.1 (AD §8.2, C30-01 to C30-13). aspec converts with its own context tables: every Schema Object
 * position of the document is converted bottom-up, and every applied rule becomes a typed planned change (`conversion`)
 * at the node's input pointer whose value is the converted node, so the round-trip gate applies exactly what the
 * converter did. Changes are listed bottom-up: applying them in order to the input yields the converted document.
 * C30-11 and C30-12 are reported as RF-005 (information, or a warning for dropped or kept validation siblings);
 * C30-13 (media-type and parameter `example`) needs no change.
 */
import { childContext, contextName, isSchemaContext, object, type Context } from '../../oas/index.ts';
import type { Finding } from '../../report/index.ts';
import {
  childPointer,
  getObject,
  getString,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { initFinding } from '../findings.ts';
import type { SourceLocation } from '../input/bundle.ts';
import { convertSchema, type SchemaEnv } from './schema30.ts';

export interface Conversion {
  readonly rule: string;
  /** Pointer of the node in the input snapshot */
  readonly pointer: string;
  /** The converted node; absent when the node is removed */
  readonly value?: Json;
}

export interface Converted {
  readonly doc: JsonObject;
  readonly conversions: readonly Conversion[];
  readonly findings: readonly Finding[];
}

export interface ConvertOptions {
  readonly keepSiblings: boolean;
  readonly locate: (pointer: string) => SourceLocation;
}

interface Env extends SchemaEnv {
  readonly encoding?: JsonObject;
}

const ROOT = object('OpenAPI');
const PATH_ITEMS = childContext(ROOT, 'webhooks', {});
const OCTET = 'application/octet-stream';
const GENERIC_MEDIA = /json|multipart\/|x-www-form-urlencoded|\*/;

function bodyMedia(media: string): string {
  return media === '' || GENERIC_MEDIA.test(media) ? OCTET : media;
}

function partMedia(env: Env, property: string): string {
  const declared = env.encoding === undefined ? undefined : getObject(env.encoding, property);
  const type = declared === undefined ? undefined : getString(declared, 'contentType');
  return type === undefined ? env.media : (type.split(',')[0] ?? '').trim();
}

/** Which member of an object opens a body: `content` of request bodies and responses, `schemas` of components. */
const BODY_MEMBERS: Readonly<Record<string, string | null>> = {
  RequestBody: 'content',
  Response: 'content',
  Components: 'schemas',
  Parameter: null,
  Header: null,
};

function isMediaTypeMap(parent: Context): boolean {
  return parent.kind === 'map' && contextName(parent) === 'map<MediaType>';
}

/** The environment of a child: bodies, media types and multipart parts. */
function childEnv(parent: Context, key: string, value: Json, env: Env): Env {
  const type = contextName(parent);
  const bodyMember = BODY_MEMBERS[type];
  if (bodyMember !== undefined) return { body: key === bodyMember, media: OCTET };
  if (isMediaTypeMap(parent)) return { body: env.body, media: bodyMedia(key), ...encodingOf(value) };
  return env;
}

function encodingOf(value: Json): { readonly encoding?: JsonObject } {
  const encoding = isJsonObject(value) ? getObject(value, 'encoding') : undefined;
  return encoding === undefined ? {} : { encoding };
}

class Converter {
  readonly conversions: Conversion[] = [];
  readonly findings: Finding[] = [];
  readonly #options: ConvertOptions;

  constructor(options: ConvertOptions) {
    this.#options = options;
  }

  node(value: Json, context: Context, pointer: string, env: Env): Json {
    if (isSchemaContext(context) && isJsonObject(value)) return this.#schema(value, pointer, env);
    if (isJsonArray(value))
      return value.map((item, index) =>
        this.node(item, childContext(context, index, item), childPointer(pointer, index), env),
      );
    if (!isJsonObject(value)) return value;
    return objectFromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        this.node(
          item,
          childContext(context, key, item),
          childPointer(pointer, key),
          childEnv(context, key, item, env),
        ),
      ]),
    );
  }

  #schema(value: JsonObject, pointer: string, env: Env): Json {
    const schema = object('Schema');
    const children = objectFromEntries(
      Object.entries(value).map(([key, item]) => [key, this.#schemaChild([key, item], schema, pointer, env)]),
    );
    const result = convertSchema(children, env, this.#options.keepSiblings);
    for (const rule of result.rules) this.conversions.push({ rule, pointer, value: result.value });
    this.#siblingFindings(pointer, result);
    return result.value;
  }

  #schemaChild([key, item]: readonly [string, Json], schema: Context, pointer: string, env: Env): Json {
    const context = childContext(schema, key, item);
    const at = childPointer(pointer, key);
    if (key !== 'properties' || !isJsonObject(item)) return this.node(item, context, at, env);
    return objectFromEntries(
      Object.entries(item).map(([name, property]) => [
        name,
        this.node(property, childContext(context, name, property), childPointer(at, name), {
          ...env,
          media: partMedia(env, name),
        }),
      ]),
    );
  }

  #siblingFindings(pointer: string, result: ReturnType<typeof convertSchema>): void {
    const location = this.#options.locate(pointer);
    if (result.annotationSiblings.length > 0)
      this.findings.push(
        initFinding('RF-005', {
          template: 'annotation-kept',
          level: 'I',
          ...location,
          actual: [...result.annotationSiblings],
        }),
      );
    if (result.validationSiblings.length === 0) return;
    const template = this.#options.keepSiblings ? 'validation-kept' : 'validation-dropped';
    this.findings.push(initFinding('RF-005', { template, ...location, actual: [...result.validationSiblings] }));
  }
}

function rootEntries(converter: Converter, doc: JsonObject): [string, Json][] {
  return Object.entries(doc).map(([key, value]): [string, Json] => {
    if (key === 'openapi') return [key, '3.1.0'];
    if (key === 'x-webhooks')
      return ['webhooks', converter.node(value, PATH_ITEMS, '/x-webhooks', { body: false, media: OCTET })];
    return [
      key,
      converter.node(value, childContext(ROOT, key, value), childPointer('', key), { body: false, media: OCTET }),
    ];
  });
}

/** Converts a 3.0 document to 3.1. */
export function convert30(doc: JsonObject, options: ConvertOptions): Converted {
  const converter = new Converter(options);
  const converted = objectFromEntries(rootEntries(converter, doc));
  const conversions = [...converter.conversions, { rule: 'C30-01', pointer: '/openapi', value: '3.1.0' }];
  if (doc['x-webhooks'] !== undefined) conversions.push({ rule: 'C30-10', pointer: '', value: converted });
  return { doc: converted, conversions, findings: converter.findings };
}
