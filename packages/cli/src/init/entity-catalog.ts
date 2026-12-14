import { readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pascalCase } from '../layout/index.ts';
import { parseVersion, resolveReference } from '../revision/index.ts';
import { asciiFold } from '../store/index.ts';
import {
  AspecError,
  getObject,
  getString,
  isJsonObject,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { parseYamlBytes } from '../yaml/index.ts';
import { stopOnErrors } from './findings.ts';
import { schemaRef } from './plan/refs.ts';
import { SCHEMA, rewriteNodeRefs, transformObject } from './plan/walk.ts';

export interface EntityDecision {
  readonly entity: string;
  readonly aliases?: ReadonlyMap<string, { readonly column: string; readonly name?: string }>;
}

export type EntityDecisions = ReadonlyMap<string, ReadonlyMap<string, EntityDecision>>;

function invalid(file: string, actual: string): never {
  throw new AspecError('config', { rule: 'IN-006', template: 'invalid-option', file, actual });
}

async function document(file: string): Promise<JsonObject> {
  const bytes = await readFile(file).catch(() => invalid(file, 'Cannot read the entity configuration file.'));
  const parsed = parseYamlBytes(bytes, { file });
  stopOnErrors(parsed.findings);
  if (!isJsonObject(parsed.value)) invalid(file, 'Expected a YAML object.');
  return parsed.value;
}

function parseAliases(choice: JsonObject, file: string): NonNullable<EntityDecision['aliases']> {
  const aliases = new Map<string, { column: string; name?: string }>();
  for (const [field, alias] of Object.entries(getObject(choice, 'aliases') ?? {})) {
    const object = isJsonObject(alias) ? alias : {};
    const column = typeof alias === 'string' ? alias : getString(object, 'column');
    const name = getString(object, 'schema');
    if (column === undefined) invalid(file, field + ': expected an entity column.');
    aliases.set(field, { column, ...(name === undefined ? {} : { name }) });
  }
  return aliases;
}

function readDecision(file: string, operation: string, pointer: string, value: Json): EntityDecision {
  const choice = isJsonObject(value) ? value : {};
  const entity = typeof value === 'string' ? value : getString(choice, 'entity');
  if (!pointer.startsWith('/') || entity === undefined)
    invalid(file, operation + ': expected a JSON Pointer mapped to an entity.');
  return { entity, aliases: parseAliases(choice, file) };
}

/** Reads the optional operationId → schema pointer → entity mapping used by the shared import. */
export async function loadEntityDecisions(file: string): Promise<EntityDecisions> {
  const operations = getObject(await document(file), 'operations');
  if (operations === undefined) invalid(file, 'Expected an operations map.');
  const result = new Map<string, Map<string, EntityDecision>>();
  for (const [operation, value] of Object.entries(operations)) {
    if (!isJsonObject(value)) invalid(file, operation + ': expected a map of schema pointers.');
    result.set(
      operation,
      new Map(
        Object.entries(value).map(([pointer, choice]) => [pointer, readDecision(file, operation, pointer, choice)]),
      ),
    );
  }
  return result;
}

interface CatalogFile {
  readonly path: string;
  readonly version: string;
  readonly name: string;
}

function catalogRef(file: string, owner: string, ref: string): { file: string; version: string } {
  const target = resolveReference(owner, ref);
  if (!target.ok || target.version === undefined || target.rest !== '')
    invalid(file, 'Expected a local reference to a whole schema version: ' + ref);
  return { file: target.file, version: target.version };
}

async function readModel(file: string, root: string, model: CatalogFile): Promise<JsonObject> {
  const content = await document(resolve(root, model.path));
  const versions = Object.keys(content).filter((key) => parseVersion(key) !== undefined);
  const schema = getObject(content, model.version);
  if (versions.length !== 1 || schema === undefined)
    invalid(file, 'The catalog reference must name the current schema version: ' + model.path);
  return schema;
}

/** Loads versioned local schema files in two passes so recursive references and shared dependencies keep their identity. */
export async function loadEntityCatalog(file: string): Promise<{
  readonly schemas: JsonObject;
  readonly entities: ReadonlySet<string>;
}> {
  const root = dirname(file);
  const entry = basename(file);
  const catalog = getObject(await document(file), 'entities');
  if (catalog === undefined) invalid(file, 'Expected an entities map.');
  const registered = new Map<string, CatalogFile>();
  const names = new Set<string>();
  const entities = new Set<string>();
  const schemas = new Map<string, JsonObject>();

  function register(owner: string, ref: string, name?: string): CatalogFile {
    const target = catalogRef(file, owner, ref);
    const previous = registered.get(target.file);
    if (previous !== undefined) {
      if (previous.version !== target.version || (name !== undefined && name !== previous.name))
        invalid(file, 'Conflicting catalog entries for ' + target.file);
      return previous;
    }
    const model = name ?? pascalCase(basename(target.file, '.yaml'));
    if (names.has(asciiFold(model))) invalid(file, 'Duplicate catalog schema name: ' + model);
    const result = { path: target.file, version: target.version, name: model };
    names.add(asciiFold(model));
    registered.set(target.file, result);
    return result;
  }

  for (const [key, value] of Object.entries(catalog)) {
    const ref = isJsonObject(value) ? getString(value, '$ref') : undefined;
    if (ref === undefined) invalid(file, key + ': expected a reference.');
    const name = /^[A-Z][A-Za-z0-9]*$/.test(key) ? key : pascalCase(key) + 'Entity';
    entities.add(register(entry, ref, name).name);
  }

  for (const model of registered.values()) {
    const schema = await readModel(file, root, model);
    schemas.set(
      model.name,
      transformObject(schema, SCHEMA, (node, context) =>
        context.kind === 'object' && context.type === 'Schema'
          ? rewriteNodeRefs(node, (ref) => schemaRef(register(model.path, ref).name))
          : node,
      ),
    );
  }
  return { schemas: objectFromEntries(schemas), entities };
}
