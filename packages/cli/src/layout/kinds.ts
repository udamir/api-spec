/**
 * File kinds (AD §4.3 rule 3): kinds come from content, not from location. An endpoint is a file with
 * `x-aspec-endpoint` (or `x-aspec-webhook`); a security scheme is a Security Scheme Object; an example file is a map of
 * Example Objects or example records; every other file is a schema. The only folder rules are what each folder may hold
 * (RV-014): a schema in the endpoint folder, a non-example in `examples/`, a non-scheme in `securitySchemes/`, a non-type
 * in `types/`, an example or a scheme in `schemas/`.
 */
import { PRIORITY, type RootKind } from '../oas/index.ts';
import { parseVersion } from '../revision/index.ts';
import { getProp, isJsonArray, isJsonObject, isString, type Json } from '../util/index.ts';
import type { TreeFolder } from './folders.ts';
import { endpointRoute } from './placement.ts';

/** What a tree file is, by content. */
export type FileKind =
  | 'openapi'
  | 'endpoint'
  | 'endpoint-examples'
  | 'schema-model'
  | 'example-model'
  | 'security-scheme'
  | 'unknown';

/** RV-014 templates. */
export type FolderProblem =
  | 'schema-in-api'
  | 'not-example'
  | 'not-scheme'
  | 'not-type'
  | 'example-in-schemas'
  | 'scheme-in-schemas'
  | 'endpoint-outside-api'
  | 'not-yaml';

export interface Classified {
  readonly kind: FileKind;
  /** The folder rule the file breaks (RV-014), if any */
  readonly problem?: FolderProblem;
}

const ROOT_KINDS: Readonly<Record<FileKind, RootKind>> = {
  openapi: 'openapi',
  endpoint: 'endpoint',
  'endpoint-examples': 'endpoint-examples',
  'schema-model': 'schema-model',
  'example-model': 'example-model',
  'security-scheme': 'security-scheme',
  unknown: 'plain',
};

/** The context root of a file kind (for ordering, paths and the effective model). */
export function rootKindOf(kind: FileKind): RootKind {
  return ROOT_KINDS[kind];
}

const SCHEME_TYPES: ReadonlySet<string> = new Set(['apiKey', 'http', 'mutualTLS', 'oauth2', 'openIdConnect']);
const SCHEMA_KEYWORDS: ReadonlySet<string> = new Set([...PRIORITY.Schema, 'x-aspec-schema', 'x-aspec-derived-from']);
const SCALAR_TYPES: ReadonlySet<string> = new Set(['string', 'number', 'integer', 'boolean', 'null']);
const STRUCTURE_KEYWORDS: readonly string[] = [
  '$ref',
  'properties',
  'patternProperties',
  'additionalProperties',
  'items',
  'prefixItems',
  'allOf',
  'anyOf',
  'not',
  'if',
  'contains',
];

/** A Security Scheme Object: `type` is one of the scheme types. */
export function isSecurityScheme(value: Json): boolean {
  if (!isJsonObject(value)) return false;
  const type = getProp(value, 'type');
  return isString(type) && SCHEME_TYPES.has(type);
}

/** A map of Example Objects or example records: a non-empty map of maps whose keys are not schema keywords. */
export function isExampleMap(value: Json): boolean {
  if (!isJsonObject(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(([key, entry]) => isJsonObject(entry) && !SCHEMA_KEYWORDS.has(key) && !key.startsWith('x-'))
  );
}

function isScalarType(type: Json | undefined): boolean {
  if (isString(type)) return SCALAR_TYPES.has(type);
  return isJsonArray(type) && type.length > 0 && type.every((item) => isString(item) && SCALAR_TYPES.has(item));
}

function isConstUnion(oneOf: Json | undefined): boolean {
  return (
    isJsonArray(oneOf) &&
    oneOf.length > 0 &&
    oneOf.every((item) => isJsonObject(item) && getProp(item, 'const') !== undefined)
  );
}

/**
 * A type (AD §4.2, §8.4 rules 2–3): an enum (`enum`, or `oneOf` of `const`) or a simple type (one scalar type with its
 * validation), without object or array structure, composition or references.
 */
export function isTypeSchema(value: Json): boolean {
  if (!isJsonObject(value) || STRUCTURE_KEYWORDS.some((key) => getProp(value, key) !== undefined)) return false;
  const type = getProp(value, 'type');
  const enumerated = isJsonArray(getProp(value, 'enum')) || isConstUnion(getProp(value, 'oneOf'));
  const oneOfOk = getProp(value, 'oneOf') === undefined || isConstUnion(getProp(value, 'oneOf'));
  return oneOfOk && (type === undefined ? enumerated : isScalarType(type));
}

/** The content a kind is decided on: the value under the version key of a model-shaped value, the value otherwise. */
function decisiveContent(value: Json): Json {
  if (!isJsonObject(value)) return value;
  const [only, second] = Object.entries(value).filter(([key]) => parseVersion(key) !== undefined);
  return only !== undefined && second === undefined ? only[1] : value;
}

/** The kind of a value by content alone. */
export function contentKind(value: Json): FileKind {
  if (endpointRoute(value) !== undefined) return 'endpoint';
  if (isSecurityScheme(value)) return 'security-scheme';
  return isExampleMap(decisiveContent(value)) ? 'example-model' : 'schema-model';
}

const ALLOWED: Readonly<Record<Exclude<TreeFolder, 'root' | 'api'>, readonly [FileKind, FolderProblem]>> = {
  schemas: ['schema-model', 'scheme-in-schemas'],
  examples: ['example-model', 'not-example'],
  securitySchemes: ['security-scheme', 'not-scheme'],
  types: ['schema-model', 'not-type'],
};

function apiKind(path: string, value: Json): Classified {
  if (path.split('/').at(-2) === '_examples') return { kind: 'endpoint-examples' };
  const kind = contentKind(value);
  return kind === 'endpoint' ? { kind } : { kind, problem: 'schema-in-api' };
}

function folderProblem(
  folder: Exclude<TreeFolder, 'root' | 'api'>,
  kind: FileKind,
  value: Json,
): FolderProblem | undefined {
  const [allowed, problem] = ALLOWED[folder];
  if (kind === 'endpoint') return 'endpoint-outside-api';
  if (folder === 'schemas' && kind === 'example-model') return 'example-in-schemas';
  if (kind !== allowed) return problem;
  return folder === 'types' && !isTypeSchema(decisiveContent(value)) ? 'not-type' : undefined;
}

/** The kind of a tree file from its folder, path and parsed value, with the folder rule it breaks (RV-014). */
export function classifyFile(input: {
  readonly path: string;
  readonly folder: TreeFolder;
  readonly value: Json;
}): Classified {
  const { path, folder, value } = input;
  if (!path.endsWith('.yaml')) return { kind: 'unknown', problem: 'not-yaml' };
  if (folder === 'root') return { kind: 'openapi' };
  if (folder === 'api') return apiKind(path, value);
  const kind = contentKind(value);
  const problem = folderProblem(folder, kind, value);
  return problem === undefined ? { kind } : { kind, problem };
}
