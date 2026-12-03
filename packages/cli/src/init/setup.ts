/**
 * Repository setup (AD §8.9, §4.4, §4.6): the manifest `aspec.yaml` with its `init` section, `.gitattributes` routing
 * every tree YAML file and every migration to the semantic merge driver and the inventory to the append-only union
 * merge (with `--collapse-generated`, generated paths marked for code-review tools), code-owner entries
 * (`--codeowners`), and `.gitignore` entries. Existing files keep their content; missing lines are appended.
 */
import { type Layout, type SharingMode } from '../layout/index.ts';
import { writeCanonical } from '../normalize/index.ts';
import { type JsonObject } from '../util/index.ts';

export interface ManifestInput {
  readonly name: string;
  readonly mode: SharingMode;
  /** `--api-folder` as given, when given */
  readonly apiFolder?: string;
  readonly stripApiPathPrefix?: string;
  /** The import record (absent for an empty tree) */
  readonly init?: { readonly input: string; readonly sourceDialect: string };
}

/** The manifest value `init` writes: format, name, non-default layout settings, sharing, the import record. */
export function manifestValue(input: ManifestInput): JsonObject {
  return {
    format: 1,
    name: input.name,
    ...(input.apiFolder === undefined ? {} : { apiFolder: input.apiFolder }),
    ...(input.stripApiPathPrefix === undefined || input.stripApiPathPrefix === ''
      ? {}
      : { stripApiPathPrefix: input.stripApiPathPrefix }),
    sharing: input.mode,
    ...(input.init === undefined ? {} : { init: { input: input.init.input, sourceDialect: input.init.sourceDialect } }),
  };
}

/** The manifest text (canonical, no header). */
export function manifestText(input: ManifestInput): string {
  return writeCanonical(manifestValue(input), 'manifest');
}

export const ATTRIBUTES_FILE = '.gitattributes';
export const IGNORE_FILE = '.gitignore';
export const ATTRIBUTES_HEADER = '# aspec: tree files and migrations merge with the aspec driver (aspec git install)';
const MERGE = 'merge=aspec text eol=lf';
const GENERATED = 'linguist-generated gitlab-generated';

/** The `.gitattributes` lines of a tree. */
export function attributeLines(layout: Layout, collapseGenerated: boolean): string[] {
  const generated = collapseGenerated ? ` ${GENERATED}` : '';
  const folders = [layout.apiFolder, 'schemas', 'examples', 'securitySchemes', 'types'];
  return [
    `/aspec.yaml ${MERGE}`,
    `/openapi.yaml ${MERGE}${generated}`,
    ...folders.map((folder) => `/${folder}/**/*.yaml ${MERGE}${generated}`),
    `/migrations/*.yaml ${MERGE}`,
    `/migrations.yaml merge=union text eol=lf${generated}`,
  ];
}

export const IGNORE_LINES: readonly string[] = ['dist/', '.aspec/'];

/** Existing text with the missing lines appended (after a header when anything is added). */
export function withLines(existing: string | undefined, lines: readonly string[], header?: string): string {
  const text = existing ?? '';
  const present = new Set(text.split('\n').map((line) => line.trim()));
  const missing = lines.filter((line) => !present.has(line));
  if (missing.length === 0) return text;
  const block = header === undefined || present.has(header) ? missing : [header, ...missing];
  return `${terminated(text)}${block.join('\n')}\n`;
}

function terminated(text: string): string {
  return text === '' || text.endsWith('\n') ? text : `${text}\n`;
}

/** The lines `.gitattributes` lacks for the tree (what `git doctor` reports as IN-007). */
export function missingAttributes(existing: string | undefined, layout: Layout): string[] {
  const present = new Set((existing ?? '').split('\n').map((line) => line.trim().split(/\s+/).slice(0, 2).join(' ')));
  return attributeLines(layout, false).filter((line) => !present.has(line.split(' ').slice(0, 2).join(' ')));
}

export type CodeOwnersHost = 'github' | 'gitlab';

/** The code-owner file of a host. */
export function codeOwnersFile(host: CodeOwnersHost): string {
  return host === 'gitlab' ? '.gitlab/CODEOWNERS' : 'CODEOWNERS';
}

/** Code-owner entries for model and policy files, the CI configuration and the code-owner file itself. */
export function codeOwnerLines(owner: string, host: CodeOwnersHost): string[] {
  const handle = owner.startsWith('@') || owner.includes('@') ? owner : `@${owner}`;
  const ci = host === 'gitlab' ? '/.gitlab-ci.yml' : '/.github/workflows/';
  return ['/aspec.yaml', '/schemas/', '/types/', '/examples/', '/securitySchemes/', ci, `/${codeOwnersFile(host)}`].map(
    (path) => `${path} ${handle}`,
  );
}
