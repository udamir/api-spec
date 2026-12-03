/**
 * Builders of OpenAPI 3.1 input fragments for the load generators. Every contract they produce imports with
 * `aspec init --mode shared --api-folder /api --strip-api-path-prefix '/api/{version}/'` and checks clean unless a
 * profile adds problems on purpose: operations have an id, a summary, a tag, a 2xx and 4xx responses; error responses
 * reference one `Error` model that only 4xx responses reach.
 */
import type { Json, JsonObject } from '../../src/util/index.ts';
import type { Prng } from './prng.ts';

/** The init options every profile shares (the SCENARIO S0 layout). */
export const INIT_LAYOUT: readonly string[] = [
  '--mode',
  'shared',
  '--api-folder',
  '/api',
  '--strip-api-path-prefix',
  '/api/{version}/',
];

export const ERROR_MODEL = 'Error';

/** `#/components/schemas/<name>` */
export function ref(name: string): JsonObject {
  return { $ref: `#/components/schemas/${name}` };
}

export function pascal(text: string): string {
  return text.replace(/(^|[^A-Za-z0-9])([A-Za-z0-9])/g, (_match, _sep: string, letter: string) => letter.toUpperCase());
}

/** The error model: reached only from 4xx responses, so init places it in `schemas/errors/`. */
export function errorSchema(): JsonObject {
  return {
    type: 'object',
    description: 'A problem the server reports.',
    required: ['code', 'message'],
    properties: {
      code: { type: 'string', description: 'Machine-readable problem code.', maxLength: 64 },
      message: { type: 'string', description: 'Human-readable explanation.', maxLength: 1024 },
    },
  };
}

const SCALARS: readonly ((rng: Prng) => JsonObject)[] = [
  (rng) => ({ type: 'string', maxLength: rng.pick([16, 32, 64, 128, 256]) }),
  (rng) => ({ type: 'integer', format: 'int32', minimum: 0, maximum: rng.pick([10, 100, 1000, 65535]) }),
  () => ({ type: 'number', format: 'double' }),
  () => ({ type: 'boolean' }),
  () => ({ type: 'string', format: 'date-time' }),
  (rng) => ({ type: 'string', pattern: `^[A-Z]{${rng.between(2, 4)}}[0-9]+$` }),
];

/** A scalar property schema with a description. */
export function scalarProperty(rng: Prng, description: string): JsonObject {
  return { description, ...rng.pick(SCALARS)(rng) };
}

export interface ObjectSpec {
  readonly rng: Prng;
  readonly description: string;
  /** Number of scalar properties `p0`, `p1`, … */
  readonly scalars: number;
  /** Properties that reference other components: property name → component name */
  readonly refs?: Readonly<Record<string, string>>;
  /** Property names listed in `required` (default: `p0` when there is one) */
  readonly required?: readonly string[];
}

/** An object schema with scalar properties `p<i>` and reference properties. */
export function objectSchema(spec: ObjectSpec): JsonObject {
  const properties: Record<string, Json> = {};
  for (let i = 0; i < spec.scalars; i++) properties[`p${i}`] = scalarProperty(spec.rng, `Field p${i}.`);
  for (const [name, target] of Object.entries(spec.refs ?? {})) properties[name] = ref(target);
  const required = spec.required ?? (spec.scalars > 0 ? ['p0'] : []);
  return {
    type: 'object',
    description: spec.description,
    ...(required.length > 0 ? { required: [...required] } : {}),
    properties,
  };
}

/** A string enum (init places it in `types/`). */
export function enumSchema(prefix: string, count: number): JsonObject {
  return {
    type: 'string',
    description: `Values of ${prefix}.`,
    enum: Array.from({ length: count }, (_, i) => `${prefix}_${i}`),
  };
}

const jsonBody = (schema: Json): JsonObject => ({ content: { 'application/json': { schema } } });

function errors(): JsonObject {
  return {
    '400': { description: 'Bad request.', ...jsonBody(ref(ERROR_MODEL)) },
    '404': { description: 'Not found.', ...jsonBody(ref(ERROR_MODEL)) },
  };
}

export interface OperationSpec {
  readonly id: string;
  readonly summary: string;
  readonly tag: string;
  readonly status?: string;
  readonly parameters?: readonly Json[];
  readonly request?: Json;
  /** The success response schema; omitted for a 204 */
  readonly response?: Json;
}

/** An operation with a 2xx response and the 400/404 error responses. */
export function operation(spec: OperationSpec): JsonObject {
  const status = spec.status ?? (spec.response === undefined ? '204' : '200');
  const success: JsonObject =
    spec.response === undefined ? { description: 'Done.' } : { description: 'Success.', ...jsonBody(spec.response) };
  return {
    tags: [spec.tag],
    summary: spec.summary,
    operationId: spec.id,
    ...(spec.parameters === undefined ? {} : { parameters: [...spec.parameters] }),
    ...(spec.request === undefined ? {} : { requestBody: { required: true, ...jsonBody(spec.request) } }),
    responses: { [status]: success, ...errors() },
  };
}

export const ID_PARAMETER: JsonObject = {
  name: 'id',
  in: 'path',
  required: true,
  description: 'Resource id.',
  schema: { type: 'string', maxLength: 64 },
};

export const LIMIT_PARAMETER: JsonObject = {
  name: 'limit',
  in: 'query',
  description: 'Page size.',
  schema: { type: 'integer', minimum: 1, maximum: 500 },
};

/** The CRUD operations of a resource, in this order (a resource with `n` operations has the first `n`). */
export const CRUD = ['list', 'create', 'get', 'replace', 'delete'] as const;
export type CrudKind = (typeof CRUD)[number];

export interface ResourceSpec {
  /** Literal path segments after `/api/v1/` (folders of the endpoint files) */
  readonly segments: readonly string[];
  /** PascalCase resource name used in operation ids */
  readonly name: string;
  /** Component schema of the resource body */
  readonly schema: string;
  readonly tag: string;
  /** How many of the CRUD operations (1..5) */
  readonly operations: number;
}

function crudOperation(kind: CrudKind, spec: ResourceSpec): JsonObject {
  const body = ref(spec.schema);
  const id = `${kind}${spec.name}`;
  const base = { id, tag: spec.tag, summary: `${kind} ${spec.name}` };
  const table: Record<CrudKind, () => JsonObject> = {
    list: () =>
      operation({
        ...base,
        parameters: [LIMIT_PARAMETER],
        response: { type: 'object', properties: { items: { type: 'array', items: body }, next: { type: 'string' } } },
      }),
    create: () => operation({ ...base, status: '201', request: body, response: body }),
    get: () => operation({ ...base, parameters: [ID_PARAMETER], response: body }),
    replace: () => operation({ ...base, parameters: [ID_PARAMETER], request: body, response: body }),
    delete: () => operation({ ...base, parameters: [ID_PARAMETER] }),
  };
  return table[kind]();
}

const METHOD: Record<CrudKind, string> = { list: 'get', create: 'post', get: 'get', replace: 'put', delete: 'delete' };

/** The path items of a resource: `/api/v1/<segments>` and `/api/v1/<segments>/{id}`. */
export function resourcePaths(spec: ResourceSpec): Record<string, JsonObject> {
  const collection = `/api/v1/${spec.segments.join('/')}`;
  const paths: Record<string, Record<string, Json>> = {};
  for (const kind of CRUD.slice(0, spec.operations)) {
    const path = kind === 'list' || kind === 'create' ? collection : `${collection}/{id}`;
    (paths[path] ??= {})[METHOD[kind]] = crudOperation(kind, spec);
  }
  return paths;
}

/** The path items of every resource. */
export function allPaths(specs: readonly ResourceSpec[]): Record<string, Json> {
  const paths: Record<string, Json> = {};
  for (const spec of specs) Object.assign(paths, resourcePaths(spec));
  return paths;
}

/** The repository path init gives the endpoint file of a CRUD operation of a resource. */
export function crudEndpointFile(spec: ResourceSpec, kind: CrudKind): string {
  return `api/${spec.segments.join('/')}/${kind}${spec.name}.yaml`;
}

export interface ContractSpec {
  readonly title: string;
  readonly paths: Readonly<Record<string, Json>>;
  readonly schemas: Readonly<Record<string, Json>>;
  readonly tags: readonly string[];
  /** Leave out the root security requirement (every operation then breaks OA-007) */
  readonly unsecured?: boolean;
}

/** The OpenAPI 3.1 document: the error model is added to the schemas, a bearer scheme secures every operation. */
export function contract(spec: ContractSpec): JsonObject {
  return {
    openapi: '3.1.0',
    info: { title: spec.title, version: '1.0.0', description: `Synthetic load-test contract (${spec.title}).` },
    servers: [{ url: 'https://api.example.com' }],
    tags: spec.tags.map((name) => ({ name, description: `Operations of ${name}.` })),
    ...(spec.unsecured === true ? {} : { security: [{ bearer: [] }] }),
    paths: { ...spec.paths },
    components: {
      schemas: { ...spec.schemas, [ERROR_MODEL]: errorSchema() },
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Bearer token.' } },
    },
  };
}
