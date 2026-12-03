/**
 * The kind of the merged file (AD §4.1, §4.3 rule 3), from its repository path and content, without reading the
 * manifest: `aspec.yaml`, `openapi.yaml`, `migrations.yaml` and `migrations/*.yaml` by path; endpoints, endpoint
 * example files, security schemes and model files (schema or example content under one version key) by content;
 * anything else is plain YAML.
 */
import { MANIFEST_FILE, INVENTORY_FILE, MIGRATIONS_FOLDER, ROOT_FILE, contentKind } from '../layout/index.ts';
import { isGeneratedKind } from '../normalize/index.ts';
import type { RootKind } from '../oas/index.ts';
import { isModelShape } from '../revision/index.ts';
import type { Json } from '../util/index.ts';
import type { FileKindInfo } from './types.ts';

const BY_PATH: ReadonlyMap<string, RootKind> = new Map([
  [MANIFEST_FILE, 'manifest'],
  [ROOT_FILE, 'openapi'],
  [INVENTORY_FILE, 'inventory'],
]);

const SCHEMA_FOLDERS: readonly string[] = ['schemas', 'types'];

/** A repository path with `/` separators and no leading `./`. */
export function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
}

function unversionedRoot(path: string): RootKind {
  return SCHEMA_FOLDERS.some((folder) => path.startsWith(`${folder}/`)) ? 'schema' : 'plain';
}

function contentRoot(path: string, value: Json | undefined): RootKind {
  if (value === undefined) return 'plain';
  const kind = contentKind(value);
  if (kind === 'endpoint') return 'endpoint';
  if (path.split('/').at(-2) === '_examples') return 'endpoint-examples';
  if (kind === 'security-scheme') return 'security-scheme';
  if (!isModelShape(value)) return unversionedRoot(path);
  return kind === 'example-model' ? 'example-model' : 'schema-model';
}

/** The kind of a file from its path and the first side that has content. */
export function detectKind(path: string, values: readonly (Json | undefined)[]): FileKindInfo {
  const normalized = normalizePath(path);
  const sample = values.find((value) => value !== undefined && value !== null);
  const byPath = BY_PATH.get(normalized);
  const inMigrations = normalized.startsWith(`${MIGRATIONS_FOLDER}/`) && normalized.endsWith('.yaml');
  const root = byPath ?? (inMigrations ? 'migration' : contentRoot(normalized, sample));
  return { root, generated: isGeneratedKind(root) };
}
