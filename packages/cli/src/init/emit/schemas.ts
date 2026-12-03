/**
 * Schema emission (AD §8.3 step 8, §5.5, §5.6, §8.4): every component reference of a schema value is rewritten by the
 * placement of its target. A file-placed target becomes a relative file reference with the `#/v1.0` fragment (the
 * version layer of step 9); an inline target becomes a copy marked `x-aspec-schema: <Name>` with the reference's
 * siblings merged in; a validation sibling next to a type or error model makes the use an inline schema with both sets
 * of keywords, marked `x-aspec-derived-from`. Files are registered when first referenced and emitted from a queue.
 */
import { pascalCase, fileNameOf, type SharingMode } from '../../layout/index.ts';
import { isSchemaContext } from '../../oas/index.ts';
import { BASE_VERSION, relativeReference } from '../../revision/index.ts';
import { deepEqual, getOr, getProp, isJsonObject, isString, type Json, type JsonObject } from '../../util/index.ts';
import type { PlacementKind } from '../plan/placement.ts';
import { componentName, siblingsOf } from '../plan/refs.ts';
import { SCHEMA, rewriteNodeRefs, transform } from '../plan/walk.ts';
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

/** Whether `$ref` siblings fold into a copy of the target keyword by keyword (what the effective model does). */
export function mergeable(siblings: JsonObject, target: Json): boolean {
  if (!isJsonObject(target) || getProp(target, '$ref') !== undefined) return false;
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

export interface SchemaScope {
  /** The file being written */
  readonly from: string;
  /** The endpoint whose content (or copy) is being written */
  readonly endpoint?: string;
  /** Components being inlined on the way here (guards against a copy of itself) */
  readonly chain: readonly string[];
}

export interface EmitterInput {
  readonly schemas: JsonObject;
  readonly kinds: ReadonlyMap<string, PlacementKind>;
  readonly mode: SharingMode;
}

const FOLDERS: Readonly<Record<PlacementKind, string>> = {
  type: 'types',
  error: 'schemas/errors',
  public: 'schemas',
  shared: 'schemas',
  'per-endpoint': 'schemas',
  inline: 'schemas',
};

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

  /** A schema value with every component reference placed. */
  schema(value: Json, scope: SchemaScope): Json {
    return transform(value, SCHEMA, (node, context) => (isSchemaContext(context) ? this.#node(node, scope) : node));
  }

  #node(node: JsonObject, scope: SchemaScope): JsonObject {
    const ref = getProp(node, '$ref');
    const name = isString(ref) ? componentName(ref) : undefined;
    const placed = name !== undefined && this.#input.kinds.has(name) ? this.#reference(node, name, scope) : node;
    return rewriteNodeRefs(placed, (mapping) => this.#mappingRef(mapping, scope));
  }

  #fileRef(name: string, scope: SchemaScope): string {
    return relativeReference(scope.from, this.pathOf(name, scope.endpoint), `/${BASE_VERSION}`);
  }

  #mappingRef(ref: string, scope: SchemaScope): string {
    const name = componentName(ref);
    return name !== undefined && this.#input.kinds.has(name) ? this.#fileRef(name, scope) : ref;
  }

  #reference(node: JsonObject, name: string, scope: SchemaScope): JsonObject {
    const kind = this.#input.kinds.get(name);
    const siblings = siblingsOf(node);
    if (kind === 'inline' && !scope.chain.includes(name)) return this.#inline(name, siblings, scope);
    const ref = this.#fileRef(name, scope);
    const target = this.content(name);
    const derived = (kind === 'type' || kind === 'error') && hasValidation(siblings) && mergeable(siblings, target);
    if (!derived) return { $ref: ref, ...siblings };
    const copy = this.schema(target, scope);
    return { [DERIVED_MARKER]: ref, ...(isJsonObject(copy) ? copy : {}), ...siblings };
  }

  #inline(name: string, siblings: JsonObject, scope: SchemaScope): JsonObject {
    const copy = this.schema(this.content(name), { ...scope, chain: [...scope.chain, name] });
    this.inlined.set(scope.from, getOr(this.inlined, scope.from, new Set<string>()).add(name));
    if (scope.endpoint !== undefined)
      this.copies.set(name, getOr(this.copies, name, new Set<string>()).add(scope.endpoint));
    return { [SCHEMA_MARKER]: name, ...(isJsonObject(copy) ? copy : {}), ...siblings };
  }
}
