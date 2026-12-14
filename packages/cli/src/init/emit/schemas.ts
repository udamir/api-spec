/**
 * Schema emission: every component reference of a schema value is rewritten by the
 * placement of its target. A file-placed target becomes a relative file reference with the `#/v1.0` fragment (the
 * version layer of step 9); an inline target becomes a copy marked `x-aspec-schema: <Name>` with the reference's
 * siblings merged in; a validation sibling next to a type or error model makes the use an inline schema with both sets
 * of keywords, marked `x-aspec-derived-from`. Files are registered when first referenced and written once.
 */
import { pascalCase, fileNameOf, type SharingMode } from '../../layout/index.ts';
import { isSchemaContext } from '../../oas/index.ts';
import { BASE_VERSION, relativeReference } from '../../revision/index.ts';
import { deepEqual, getOr, getProp, isJsonObject, isString, type Json, type JsonObject } from '../../util/index.ts';
import type { PlacementKind } from '../plan/placement.ts';
import { componentName, siblingsOf } from '../plan/refs.ts';
import { SCHEMA, rewriteNodeRefs, transform, transformObject, type Visit } from '../plan/walk.ts';
import { ANNOTATIONS } from '../convert/schema30.ts';

export const SCHEMA_MARKER = 'x-aspec-schema';
export const DERIVED_MARKER = 'x-aspec-derived-from';

/** Siblings whose meaning depends on adjacent keywords (kept unmerged by the effective model, `compare/schema.ts`). */
const SIBLING_BLOCKERS: ReadonlySet<string> = new Set([
  'properties',
  'patternProperties',
  'additionalProperties',
  'unevaluatedProperties',
  'items',
  'prefixItems',
  'unevaluatedItems',
  'contains',
  'minContains',
  'maxContains',
  'if',
  'then',
  'else',
  'discriminator',
]);

const OVERRIDE_ANNOTATIONS = new Set(['title', 'description', '$comment', 'example', 'externalDocs', 'xml']);

/** Whether `$ref` siblings fold into a copy of the target keyword by keyword (what the effective model does). */
export function mergeable(siblings: JsonObject, target: Json): target is JsonObject {
  if (!isJsonObject(target)) return false;
  const keys = Object.keys(siblings);
  if (keys.length > 0 && keys.every((key) => OVERRIDE_ANNOTATIONS.has(key))) return true;
  if (getProp(target, '$ref') !== undefined) return false;
  return Object.entries(siblings).every(([key, value]) => {
    if (key.startsWith('x-')) return true;
    if ((key.startsWith('$') && key !== '$comment') || SIBLING_BLOCKERS.has(key)) return false;
    const own = getProp(target, key);
    return own === undefined || deepEqual(own, value);
  });
}

function hasValidation(siblings: JsonObject): boolean {
  return Object.keys(siblings).some((key) => !ANNOTATIONS.has(key) && !key.startsWith('x-'));
}

export interface SchemaFile {
  readonly path: string;
  /** The input component */
  readonly component: string;
  /** The component name in the tree (the file name): the input name, or `<Op><Name>` for an endpoint's copy */
  readonly name: string;
  readonly endpoint?: string;
}

/** A component being inlined on the way here, at its content pointer in the file being written. */
export interface ChainEntry {
  readonly name: string;
  readonly pointer: string;
}

export interface SchemaScope {
  /** The file being written */
  readonly from: string;
  /** The endpoint whose content (or copy) is being written */
  readonly endpoint?: string;
  /** Components inlined on the way here; a reference to one of them points at its position in this file */
  readonly chain: readonly ChainEntry[];
  /** Content pointer of the value being written within the file */
  readonly at: string;
}

export interface EmitterInput {
  readonly schemas: JsonObject;
  readonly kinds: ReadonlyMap<string, PlacementKind>;
  readonly mode: SharingMode;
}

interface Site {
  readonly scope: SchemaScope;
  /** Content pointer of the referring node in the file being written */
  readonly pointer: string;
}

const FOLDERS: Readonly<Record<PlacementKind, string>> = {
  type: 'types',
  error: 'schemas/errors',
  public: 'schemas',
  shared: 'schemas',
  'per-endpoint': 'schemas',
  inline: 'schemas',
};

function versioned(pointer: string): string {
  return `/${BASE_VERSION}${pointer}`;
}

export class SchemaEmitter {
  /** Registered schema files by path */
  readonly files = new Map<string, SchemaFile>();
  /** Markers inlined into each file */
  readonly inlined = new Map<string, Set<string>>();
  /** Endpoints holding an inline copy of each marker */
  readonly copies = new Map<string, Set<string>>();
  readonly #input: EmitterInput;
  readonly #queue: SchemaFile[] = [];

  constructor(input: EmitterInput) {
    this.#input = input;
  }

  /** The next registered file to write. */
  next(): SchemaFile | undefined {
    return this.#queue.shift();
  }

  /** The content of an input component. */
  content(component: string): Json {
    return this.#input.schemas[component] ?? true;
  }

  /** The repository path of a file-placed component (registered for writing). */
  pathOf(component: string, endpoint?: string): string {
    const kind = getOr(this.#input.kinds, component, 'public');
    const own = kind === 'per-endpoint' ? endpoint : undefined;
    const name = own === undefined ? component : `${pascalCase(own)}${component}`;
    const path = `${FOLDERS[kind]}/${fileNameOf(name)}`;
    if (!this.files.has(path)) {
      const file: SchemaFile = { path, component, name, ...(own === undefined ? {} : { endpoint: own }) };
      this.files.set(path, file);
      this.#queue.push(file);
    }
    return path;
  }

  /** The content of a registered file with every reference placed. */
  emitted(file: SchemaFile): Json {
    return this.schema(this.content(file.component), {
      from: file.path,
      chain: [{ name: file.component, pointer: '' }],
      at: '',
      ...(file.endpoint === undefined ? {} : { endpoint: file.endpoint }),
    });
  }

  /** A schema value with every component reference placed. */
  schema(value: Json, scope: SchemaScope): Json {
    return transform(value, SCHEMA, this.#visit(scope));
  }

  #visit(scope: SchemaScope): Visit {
    return (node, context, pointer) =>
      isSchemaContext(context) ? this.#node(node, { scope, pointer: `${scope.at}${pointer}` }) : node;
  }

  #node(node: JsonObject, site: Site): JsonObject {
    const ref = getProp(node, '$ref');
    const name = isString(ref) ? componentName(ref) : undefined;
    const placed = name !== undefined && this.#input.kinds.has(name) ? this.#reference(node, name, site) : node;
    return rewriteNodeRefs(placed, (mapping) => this.#mappingRef(mapping, site.scope));
  }

  #fileRef(name: string, scope: SchemaScope): string {
    const entry = scope.chain.find((item) => item.name === name);
    if (entry !== undefined) return relativeReference(scope.from, scope.from, versioned(entry.pointer));
    return relativeReference(scope.from, this.pathOf(name, scope.endpoint), versioned(''));
  }

  #mappingRef(ref: string, scope: SchemaScope): string {
    const name = componentName(ref);
    return name !== undefined && this.#input.kinds.has(name) ? this.#fileRef(name, scope) : ref;
  }

  #reference(node: JsonObject, name: string, site: Site): JsonObject {
    const siblings = siblingsOf(node);
    const kind = this.#input.kinds.get(name);
    const inChain = site.scope.chain.some((item) => item.name === name);
    if (kind === 'inline' && !inChain) return this.#inline(name, siblings, site);
    const ref = this.#fileRef(name, site.scope);
    const target = this.content(name);
    if ((kind === 'type' || kind === 'error') && hasValidation(siblings) && mergeable(siblings, target)) {
      const copy = transformObject(target, SCHEMA, this.#visit({ ...site.scope, at: site.pointer }));
      return { [DERIVED_MARKER]: ref, ...copy, ...siblings };
    }
    return { $ref: ref, ...siblings };
  }

  #inline(name: string, siblings: JsonObject, site: Site): JsonObject {
    const { scope, pointer } = site;
    const copy = this.schema(this.content(name), { ...scope, chain: [...scope.chain, { name, pointer }], at: pointer });
    this.inlined.set(scope.from, getOr(this.inlined, scope.from, new Set<string>()).add(name));
    if (scope.endpoint !== undefined)
      this.copies.set(name, getOr(this.copies, name, new Set<string>()).add(scope.endpoint));
    return { [SCHEMA_MARKER]: name, ...(isJsonObject(copy) ? copy : {}), ...siblings };
  }
}
