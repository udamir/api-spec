import { parse as parseYamlText } from 'yaml';
import { compileSchema, type ValidateFunction } from '../util/ajv.ts';

/** Manifest (HLD §2.4, Appendix B). */
export interface Manifest {
  format: 1;
  name: string;
  dialect: '3.1';
  /** `style: 'paths'` (HLD 1.10): operations as `<operationId>.yaml` files in folders named by the literal path segments; `folders`: one folder per operation (HLD 1.9). */
  layout: { root: string; templates: string; clonePrefixLength: number; maxPathLength?: number; style: 'folders' | 'paths'; pathsDir: string; stripPathPrefix: string;
    /** `openapi.yaml` lists every operation as a per-method $ref (decision 55); default: on with `style: paths`. */
    rootIndex?: boolean };
  sharing: { allow: ('enums' | 'types' | 'errors' | 'securitySchemes')[]; exceptions: { name: string; reason: string; expires: string }[] };
  lint: { strict: boolean; severity: Record<string, string>; thresholds: Record<string, number>; exceptions: { rule: string; file: string; pointer?: string; reason: string; expires?: string }[]; credentialHeaderPatterns: string[] };
  bundle: {
    outDir: string;
    outputs: Record<string, { file: string; allof: 'merge' | 'keep'; refs: 'internal' | 'inline' | 'keep-files'; format: 'yaml' | 'json' }>;
    removeUnusedAfterMerge: boolean; stripExtensions: string[]; stampSource: boolean; sourcemap: boolean;
  };
  package: Record<string, unknown>;
  split: {
    source: string; input?: string;
    baseStore?: { url: string; tokenEnv: string; type?: 'http' | 'gitlab-generic' | 'nexus-raw'; auth?: string };
    dialectCheck: 'strict' | 'warn'; extractInline: 'off' | 'objects' | 'all';
    operationIds: Record<string, string>; names: Record<string, string>; localTypes: string[]; exceptionExpiryDays: number;
    /** generated operationIds: `path` = `<method><PathPascal>` (HLD 1.9); `resource` = resource rule (HLD 1.10). Default: `resource` with layout style `paths`, else `path`. */
    operationIdRule?: 'path' | 'resource';
  };
  review?: { mdMaxChars?: number };
}

export const MANIFEST_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  required: ['format', 'name', 'dialect'],
  properties: {
    format: { const: 1 },
    name: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$' },
    dialect: { const: '3.1' },
    layout: { type: 'object', additionalProperties: false, properties: {
      root: { type: 'string' }, templates: { type: 'string' }, clonePrefixLength: { type: 'integer', minimum: 1 }, maxPathLength: { type: 'integer', minimum: 1 },
      style: { enum: ['folders', 'paths'] }, pathsDir: { type: 'string' }, stripPathPrefix: { type: 'string', pattern: '^(/[^/{}]+)*$' }, rootIndex: { type: 'boolean' } } },
    sharing: { type: 'object', additionalProperties: false, properties: {
      allow: { type: 'array', items: { enum: ['enums', 'types', 'errors', 'securitySchemes'] }, uniqueItems: true },
      exceptions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'reason', 'expires'], properties: {
        name: { type: 'string' }, reason: { type: 'string', minLength: 1 }, expires: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } } } } } },
    lint: { type: 'object', additionalProperties: false, properties: {
      strict: { type: 'boolean' },
      severity: { type: 'object', additionalProperties: { enum: ['E', 'W', 'I', 'off'] } },
      thresholds: { type: 'object', additionalProperties: false, properties: { 'GR-003': { type: 'integer', minimum: 1 }, 'GR-004': { type: 'integer', minimum: 1 }, 'GR-005': { type: 'integer', minimum: 1 }, 'GR-006': { type: 'integer', minimum: 1 } } },
      exceptions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['rule', 'file', 'reason'], properties: {
        rule: { type: 'string' }, file: { type: 'string' }, pointer: { type: 'string' }, reason: { type: 'string' }, expires: { type: 'string' } } } },
      credentialHeaderPatterns: { type: 'array', items: { type: 'string' } } } },
    bundle: { type: 'object', additionalProperties: false, properties: {
      outDir: { type: 'string' },
      outputs: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false, required: ['file'], properties: {
        file: { type: 'string' }, allof: { enum: ['merge', 'keep'] }, refs: { enum: ['internal', 'inline', 'keep-files'] }, format: { enum: ['yaml', 'json'] } } } },
      removeUnusedAfterMerge: { type: 'boolean' }, stripExtensions: { type: 'array', items: { type: 'string' } }, stampSource: { type: 'boolean' }, sourcemap: { type: 'boolean' } } },
    package: { type: 'object' },
    split: { type: 'object', additionalProperties: false, properties: {
      source: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$' }, input: { type: 'string' },
      baseStore: { type: 'object', additionalProperties: false, required: ['url'], properties: {
        url: { type: 'string', pattern: '^https?://' }, tokenEnv: { type: 'string' }, type: { enum: ['http', 'gitlab-generic', 'nexus-raw'] }, auth: { type: 'string' } } },
      dialectCheck: { enum: ['strict', 'warn'] }, extractInline: { enum: ['off', 'objects', 'all'] },
      operationIds: { type: 'object', additionalProperties: { type: 'string' } }, operationIdRule: { enum: ['path', 'resource'] }, names: { type: 'object', additionalProperties: { type: 'string' } },
      localTypes: { type: 'array', items: { type: 'string' } }, exceptionExpiryDays: { type: 'integer', minimum: 1 } } },
    review: { type: 'object', additionalProperties: false, properties: { mdMaxChars: { type: 'integer', minimum: 1000 } } },
  },
} as const;

let validator: ValidateFunction | undefined;

export interface ManifestResult { manifest?: Manifest; errors: { path: string; message: string }[] }

export function loadManifest(text: string): ManifestResult {
  let raw: unknown;
  try { raw = parseYamlText(text); } catch (e) { return { errors: [{ path: '', message: String(e) }] }; }
  validator ??= compileSchema(MANIFEST_SCHEMA);
  if (!validator(raw)) return { errors: (validator.errors ?? []).map((e) => ({ path: e.instancePath, message: e.message ?? 'invalid' })) };
  const lay = (raw as { layout?: { root?: string; style?: string; pathsDir?: string } }).layout;
  if (lay && /^\.?\/?$/.test(lay.root ?? 'api') && !(lay.style === 'paths' && (lay.pathsDir ?? '').replace(/\/$/, '') !== '')) {
    return { errors: [{ path: '/layout/root', message: 'a tree root at the manifest folder needs layout.style: paths and a non-empty layout.pathsDir' }] };
  }
  return { manifest: withDefaults(raw as Partial<Manifest>), errors: [] };
}

export function withDefaults(m: Partial<Manifest>): Manifest {
  const name = m.name ?? 'api';
  return {
    format: 1, name, dialect: '3.1',
    layout: normalizeLayout({ root: 'api', templates: 'templates', clonePrefixLength: 60, style: 'folders', pathsDir: '', stripPathPrefix: '', ...m.layout }),
    sharing: { allow: ['enums', 'types', 'errors', 'securitySchemes'], exceptions: [], ...m.sharing },
    lint: { strict: false, severity: {}, thresholds: { 'GR-003': 5, 'GR-004': 3, 'GR-005': 20, 'GR-006': 200 }, exceptions: [], credentialHeaderPatterns: ['X-Api-Key', 'X-Auth-*'], ...m.lint },
    bundle: {
      outDir: 'dist',
      outputs: {
        render: { file: `${name}.yaml`, allof: 'merge', refs: 'internal', format: 'yaml' },
        generator: { file: `${name}.generator.yaml`, allof: 'keep', refs: 'internal', format: 'yaml' },
      },
      removeUnusedAfterMerge: false, stripExtensions: [], stampSource: false, sourcemap: false, ...m.bundle,
    },
    package: m.package ?? {},
    split: { source: 'default', dialectCheck: 'warn', extractInline: 'objects', operationIds: {}, names: {}, localTypes: [], exceptionExpiryDays: 180, ...m.split },
    ...(m.review ? { review: m.review } : {}),
  };
}

/** `layout.root` of `.` (or empty) means the manifest's own folder; stored as ''. */
function normalizeLayout(l: Manifest['layout']): Manifest['layout'] {
  return { ...l, root: l.root.replace(/^\.\/?$/, '').replace(/\/$/, ''), pathsDir: l.pathsDir.replace(/\/$/, '') };
}
