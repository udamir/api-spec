/**
 * The manifest `aspec.yaml` (AD §4.6): its JSON Schema (shipped as `aspec rules --manifest-schema`), parsing with
 * defaults, and setting precedence (flags > manifest > defaults). Unknown keys and invalid values are IN-006; the
 * manifest is authored (no generated-file header) and changed only through a reviewed MR.
 */
import { CORE_REGISTRY, createFinding, type Finding, type SourceRange } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';
import {
  compileJsonSchema,
  getArray,
  getObject,
  getProp,
  isJsonObject,
  isString,
  optional,
  resolveSetting,
  type Json,
  type JsonObject,
  type ResolvedSetting,
  type SchemaValidator,
} from '../util/index.ts';
import { parseYamlBytes } from '../yaml/index.ts';
import { RESERVED_FOLDERS, normalizeFolder } from './folders.ts';

export type SharingMode = 'isolated' | 'shared';
export type BundleOutput = 'render' | 'generator';
export type BundleDialect = 'tree' | 'source';
export type SeverityOverride = 'E' | 'N' | 'W' | 'I' | 'off';

export interface LintException {
  readonly rule: string;
  readonly file?: string;
  readonly pointer?: string;
  readonly reason: string;
  /** ISO date `YYYY-MM-DD`, compared with the reference date */
  readonly expires: string;
}

export interface Manifest {
  readonly format: 1;
  readonly name: string;
  readonly dialect: '3.1';
  /** Repository folder of endpoint files, without slashes (`api`) */
  readonly apiFolder: string;
  /** Literal route prefix not mirrored as folders (`/api/{version}/`), `''` for none */
  readonly stripApiPathPrefix: string;
  readonly sharing: SharingMode;
  readonly change: { readonly tagPattern: string };
  readonly layout: { readonly clonePrefixLength: number };
  readonly lint: {
    readonly severities: Readonly<Record<string, SeverityOverride>>;
    readonly exceptions: readonly LintException[];
    readonly credentialHeaderPatterns: readonly string[];
  };
  readonly bundle: {
    readonly outputs: readonly BundleOutput[];
    readonly dialect: BundleDialect;
    readonly stampSource: boolean;
    readonly stripExtensions: readonly string[];
  };
  /** Opaque metadata for package jobs */
  readonly package: JsonObject;
  /** Written once by init, informational */
  readonly init?: JsonObject;
}

export const MANIFEST_FILE = 'aspec.yaml';
export const DEFAULT_TAG_PATTERN = '^[A-Z][A-Z0-9]+-\\d+$';
export const DEFAULT_CLONE_PREFIX_LENGTH = 60;

const RULE_ID = '^[A-Z]{2}-\\d{3}$';
// a segment never starts with a dot: no `.` or `..` (leaving the root), no `.git` or `.aspec`
const FOLDER = '^/?[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*/?$';
const PREFIX = '^$|^(/([^/{}]+|\\{[A-Za-z0-9_]+\\}))+/?$';

/** JSON Schema 2020-12 of `aspec.yaml` (`aspec rules --manifest-schema`). */
export const MANIFEST_SCHEMA: JsonObject = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'aspec manifest (aspec.yaml)',
  type: 'object',
  additionalProperties: false,
  required: ['format', 'name'],
  properties: {
    format: { const: 1, description: 'Manifest format version.' },
    name: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$', description: 'API name: bundle file names, packages.' },
    dialect: { const: '3.1', description: 'Tree dialect.' },
    apiFolder: { type: 'string', pattern: FOLDER, description: 'Endpoint folder (default /api).' },
    stripApiPathPrefix: {
      type: 'string',
      pattern: PREFIX,
      description: 'Route prefix not mirrored as folders; {version} stands for one segment (default: none).',
    },
    sharing: { enum: ['isolated', 'shared'], description: 'Sharing mode, chosen at init (default isolated).' },
    change: {
      type: 'object',
      additionalProperties: false,
      properties: { tagPattern: { type: 'string', minLength: 1, description: 'Regular expression of ticket ids.' } },
    },
    layout: {
      type: 'object',
      additionalProperties: false,
      properties: { clonePrefixLength: { type: 'integer', minimum: 0, maximum: 200 } },
    },
    lint: {
      type: 'object',
      additionalProperties: false,
      properties: {
        severities: {
          type: 'object',
          propertyNames: { pattern: RULE_ID },
          additionalProperties: { enum: ['E', 'N', 'W', 'I', 'off'] },
        },
        exceptions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['rule', 'reason', 'expires'],
            properties: {
              rule: { type: 'string', pattern: RULE_ID },
              file: { type: 'string' },
              pointer: { type: 'string' },
              reason: { type: 'string', minLength: 1 },
              expires: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
            },
          },
        },
        credentialHeaderPatterns: { type: 'array', items: { type: 'string', minLength: 1 } },
      },
    },
    bundle: {
      type: 'object',
      additionalProperties: false,
      properties: {
        outputs: { type: 'array', minItems: 1, uniqueItems: true, items: { enum: ['render', 'generator'] } },
        dialect: { enum: ['tree', 'source'] },
        stampSource: { type: 'boolean' },
        stripExtensions: { type: 'array', items: { type: 'string', minLength: 1 } },
      },
    },
    package: { type: 'object' },
    init: { type: 'object' },
  },
};

let validator: SchemaValidator | undefined;

function validate(value: unknown): ReturnType<SchemaValidator> {
  validator ??= compileJsonSchema(MANIFEST_SCHEMA);
  return validator(value);
}

function strings(object: JsonObject | undefined, key: string): readonly string[] | undefined {
  const list = object === undefined ? undefined : getArray(object, key);
  return list?.filter(isString);
}

function stringOr(object: JsonObject | undefined, key: string, fallback: string): string {
  const value = object === undefined ? undefined : getProp(object, key);
  return isString(value) ? value : fallback;
}

function numberOr(object: JsonObject | undefined, key: string, fallback: number): number {
  const value = object === undefined ? undefined : getProp(object, key);
  return typeof value === 'number' ? value : fallback;
}

const SEVERITIES: readonly string[] = ['E', 'N', 'W', 'I', 'off'];
const isSeverity = (value: Json): value is SeverityOverride => isString(value) && SEVERITIES.includes(value);

function severities(lint: JsonObject | undefined): Record<string, SeverityOverride> {
  const out: Record<string, SeverityOverride> = {};
  for (const [rule, level] of Object.entries(getObject(lint ?? {}, 'severities') ?? {}))
    if (isSeverity(level)) out[rule] = level;
  return out;
}

function exceptionOf(value: Json): LintException[] {
  if (!isJsonObject(value)) return [];
  const read = (key: string): string | undefined => {
    const member = getProp(value, key);
    return isString(member) ? member : undefined;
  };
  return [
    {
      rule: read('rule') ?? '',
      ...optional('file', read('file')),
      ...optional('pointer', read('pointer')),
      reason: read('reason') ?? '',
      expires: read('expires') ?? '',
    },
  ];
}

function lintOf(value: JsonObject): Manifest['lint'] {
  const lint = getObject(value, 'lint');
  return {
    severities: severities(lint),
    exceptions: (getArray(lint ?? {}, 'exceptions') ?? []).flatMap(exceptionOf),
    credentialHeaderPatterns: strings(lint, 'credentialHeaderPatterns') ?? [],
  };
}

const OUTPUTS: readonly string[] = ['render', 'generator'];
const isOutput = (value: string): value is BundleOutput => OUTPUTS.includes(value);

function bundleOf(value: JsonObject): Manifest['bundle'] {
  const bundle = getObject(value, 'bundle');
  return {
    outputs: (strings(bundle, 'outputs') ?? OUTPUTS).filter(isOutput),
    dialect: stringOr(bundle, 'dialect', 'tree') === 'source' ? 'source' : 'tree',
    stampSource: getProp(bundle ?? {}, 'stampSource') === true,
    stripExtensions: strings(bundle, 'stripExtensions') ?? [],
  };
}

/** A manifest value (already valid against the schema) with every default filled in. */
export function manifestOf(value: JsonObject): Manifest {
  return {
    format: 1,
    name: stringOr(value, 'name', 'api'),
    dialect: '3.1',
    apiFolder: normalizeFolder(stringOr(value, 'apiFolder', '/api')),
    stripApiPathPrefix: stringOr(value, 'stripApiPathPrefix', ''),
    sharing: stringOr(value, 'sharing', 'isolated') === 'shared' ? 'shared' : 'isolated',
    change: { tagPattern: stringOr(getObject(value, 'change'), 'tagPattern', DEFAULT_TAG_PATTERN) },
    layout: {
      clonePrefixLength: numberOr(getObject(value, 'layout'), 'clonePrefixLength', DEFAULT_CLONE_PREFIX_LENGTH),
    },
    lint: lintOf(value),
    bundle: bundleOf(value),
    package: getObject(value, 'package') ?? {},
    ...optional('init', getObject(value, 'init')),
  };
}

/** The manifest of a new API with every default (`init` without a manifest). */
export function defaultManifest(name = 'api'): Manifest {
  return manifestOf({ format: 1, name });
}

function invalid(pointer: string, ranges: ReadonlyMap<string, SourceRange>, file: string): Finding {
  return createFinding(CORE_REGISTRY.require('IN-006'), {
    template: 'invalid-manifest',
    file,
    pointer,
    ...optional('range', ranges.get(pointer)),
  });
}

function compiles(pattern: string): boolean {
  try {
    return new RegExp(pattern, 'u').source !== '';
  } catch {
    return false;
  }
}

/** Value problems the schema cannot express: an endpoint folder that is another tree folder, a broken tag pattern. */
function semanticProblems(value: JsonObject): string[] {
  const problems: string[] = [];
  const folder = getProp(value, 'apiFolder');
  if (isString(folder) && RESERVED_FOLDERS.has(normalizeFolder(folder).replace(/\/.*$/s, '')))
    problems.push('/apiFolder');
  const pattern = getProp(getObject(value, 'change') ?? {}, 'tagPattern');
  if (isString(pattern) && !compiles(pattern)) problems.push('/change/tagPattern');
  return problems;
}

export interface ManifestResult {
  /** The manifest with defaults; `undefined` when the file does not parse or is invalid */
  readonly manifest?: Manifest;
  readonly findings: readonly Finding[];
}

/** Parses and validates manifest bytes (IN-001..IN-004 for the YAML, IN-006 for every invalid value or unknown key). */
export function parseManifest(bytes: Uint8Array, file = MANIFEST_FILE): ManifestResult {
  const parsed = parseYamlBytes(bytes, { file });
  if (!parsed.ok) return { findings: parsed.findings };
  const value = parsed.value;
  const violations = validate(value).map((violation) => violation.pointer);
  const pointers = isJsonObject(value) ? [...violations, ...semanticProblems(value)] : violations;
  const findings = [...new Set(pointers)].map((pointer) => invalid(pointer, parsed.ranges, file));
  if (findings.length > 0 || !isJsonObject(value)) return { findings };
  return { manifest: manifestOf(value), findings: [] };
}

/** Reads the manifest of a store; a missing file is RT-002 `file-missing`. */
export async function readManifest(store: FileStore, file = MANIFEST_FILE): Promise<ManifestResult> {
  const bytes = await store.read(file);
  if (bytes !== undefined) return parseManifest(bytes, file);
  return { findings: [createFinding(CORE_REGISTRY.require('RT-002'), { template: 'file-missing', file })] };
}

/** Command-line flags that override manifest settings (AD §4.6). */
export interface LayoutFlags {
  readonly apiFolder?: string;
  readonly stripApiPathPrefix?: string;
  readonly sharing?: SharingMode;
}

export interface EffectiveLayout {
  readonly apiFolder: ResolvedSetting<string>;
  readonly stripApiPathPrefix: ResolvedSetting<string>;
  readonly sharing: ResolvedSetting<SharingMode>;
}

/** Placement settings with their source: a flag overrides the manifest, which overrides the default. */
export function effectiveLayout(manifest: Manifest | undefined, flags: LayoutFlags = {}): EffectiveLayout {
  return {
    apiFolder: resolveSetting({
      ...optional('flag', flags.apiFolder === undefined ? undefined : normalizeFolder(flags.apiFolder)),
      ...optional('manifest', manifest?.apiFolder),
      fallback: 'api',
    }),
    stripApiPathPrefix: resolveSetting({
      ...optional('flag', flags.stripApiPathPrefix),
      ...optional('manifest', manifest?.stripApiPathPrefix),
      fallback: '',
    }),
    sharing: resolveSetting({
      ...optional('flag', flags.sharing),
      ...optional('manifest', manifest?.sharing),
      fallback: 'isolated',
    }),
  };
}
