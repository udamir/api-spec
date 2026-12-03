/**
 * The fixed folders of the tree (AD §4.1, §4.3 rule 1): the endpoint folder (`apiFolder`, default `api`), `schemas/`,
 * `examples/`, `securitySchemes/`, `types/`, and `openapi.yaml` at the root. aspec reads these and ignores the rest of
 * the repository; `migrations/`, `migrations.yaml` and `aspec.yaml` are read by their own modules.
 */

/** Tree folders by role; `root` is `openapi.yaml`. */
export type TreeFolder = 'root' | 'api' | 'schemas' | 'examples' | 'securitySchemes' | 'types';

/** The model and plain folders whose names are fixed. */
export const FIXED_FOLDERS: Readonly<Record<Exclude<TreeFolder, 'root' | 'api'>, string>> = {
  schemas: 'schemas',
  examples: 'examples',
  securitySchemes: 'securitySchemes',
  types: 'types',
};

/** Names an endpoint folder may not take: the fixed folders and the migration folder. */
export const RESERVED_FOLDERS: ReadonlySet<string> = new Set([...Object.values(FIXED_FOLDERS), 'migrations', '.aspec']);

export const ROOT_FILE = 'openapi.yaml';
export const INVENTORY_FILE = 'migrations.yaml';
export const MIGRATIONS_FOLDER = 'migrations';

/** A configured folder (`/api`, `api/`, `/v1/api`) as a repository folder path without slashes at either end. */
export function normalizeFolder(folder: string): string {
  return folder.replace(/^\/+/, '').replace(/\/+$/, '');
}

/** Placement settings every layout function needs. */
export interface Layout {
  /** Repository folder of endpoint files (`api`) */
  readonly apiFolder: string;
  /** Literal route prefix not mirrored as folders (`/api/{version}/`), `''` for none */
  readonly stripApiPathPrefix: string;
}

export const DEFAULT_LAYOUT: Layout = { apiFolder: 'api', stripApiPathPrefix: '' };

const FIXED_ROLES: readonly (readonly [string, TreeFolder])[] = [
  [FIXED_FOLDERS.schemas, 'schemas'],
  [FIXED_FOLDERS.examples, 'examples'],
  [FIXED_FOLDERS.securitySchemes, 'securitySchemes'],
  [FIXED_FOLDERS.types, 'types'],
];

/** Names operating systems and editors drop next to files (Finder, Explorer, backups, vim swap and emacs lock files). */
const DROPPINGS = /^(?:\.DS_Store|Thumbs\.db|desktop\.ini|\..+\.sw[a-p]|\.#.*|.*~)$/;

/**
 * Whether a path is a file an operating system or editor dropped into a folder: never committed in practice, so it is
 * no tree file (not an unrecorded change, not a file of the wrong kind) wherever it lies.
 */
export function isDropping(path: string): boolean {
  return DROPPINGS.test(path.slice(path.lastIndexOf('/') + 1));
}

/**
 * Whether a path has a `.git` segment in any case: git never tracks a file under one (and APFS and NTFS fold case), so
 * a file written there would silently drop out of the next commit. Such a path is never a tree file.
 */
export function hasGitSegment(path: string): boolean {
  return path.split('/').some((segment) => segment.toLowerCase() === '.git');
}

/**
 * The tree folder of a repository path, or `undefined` for a file outside the tree (or a dropping in a tree folder, or a
 * path with a `.git` segment).
 */
export function treeFolderOf(path: string, layout: Layout): TreeFolder | undefined {
  if (isDropping(path) || hasGitSegment(path)) return undefined;
  if (path === ROOT_FILE) return 'root';
  if (path.startsWith(`${layout.apiFolder}/`)) return 'api';
  return FIXED_ROLES.find(([folder]) => path.startsWith(`${folder}/`))?.[1];
}
