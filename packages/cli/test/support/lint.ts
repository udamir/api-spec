/**
 * Check fixtures: tree files written from JSON values (model files, endpoints), and running the check pipeline or a
 * single stage on an in-memory tree.
 *
 * - `modelFile(content)`, `endpointFile(route, body)`, `plainFile(value)`: canonical tree file text with the header.
 * - `withFiles(base, changes)`: a file map with files replaced (`null` removes one).
 * - `checkFiles(files, options)`: `runCheck` with the default stages on a file map (manifest from `aspec.yaml`).
 * - `stageFindings(stage, files)`: the findings of one stage.
 * - `writeFiles(dir, files)`, `treeDir(files)`: a file map on disk (for CLI runs).
 */
import { DEFAULT_STAGES, runCheck, type CheckResult, type Stage } from '../../src/lint/index.ts';
import { defaultManifest, loadTree, parseManifest, type Manifest } from '../../src/layout/index.ts';
import { createRuleRegistry, CORE_RULES, type Finding } from '../../src/report/index.ts';
import { LINT_RULES } from '../../src/lint/index.ts';
import { RV_RULES } from '../../src/revision/index.ts';
import { LAYOUT_RULES } from '../../src/layout/index.ts';
import type { Json } from '../../src/util/index.ts';
import { serializeYaml } from '../../src/yaml/index.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tempDir } from './tempDir.ts';
import { memoryStore, type FileMap } from './tree.ts';

export const CHECK_RULES = createRuleRegistry([...CORE_RULES, ...RV_RULES, ...LAYOUT_RULES, ...LINT_RULES]);

/** A model file: the content under `v1.0` and a BASELINE history entry. */
export function modelFile(content: Json, version = 'v1.0'): string {
  return serializeYaml(
    { [version]: content, migrations: { [version]: { tag: 'BASELINE', note: 'fixture' } } },
    { header: true },
  );
}

/** An endpoint file: marker, versions and the Operation Object members. */
export function endpointFile(route: string, body: Readonly<Record<string, Json>> = {}): string {
  return serializeYaml(
    { 'x-aspec-endpoint': route, 'x-aspec-versions': { 'v1.0': 'BASELINE' }, ...body },
    { header: true },
  );
}

/** Any other generated file (security scheme, root). */
export function plainFile(value: Json): string {
  return serializeYaml(value, { header: true });
}

/** A file map with files added or replaced; `null` removes a file. */
export function withFiles(base: FileMap, changes: Readonly<Record<string, string | null>>): FileMap {
  const out: Record<string, string> = { ...base };
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) delete out[path];
    else out[path] = text;
  }
  return out;
}

function manifestOf(files: FileMap): Manifest {
  const text = files['aspec.yaml'];
  const parsed = text === undefined ? undefined : parseManifest(new TextEncoder().encode(text)).manifest;
  return parsed ?? defaultManifest();
}

export interface CheckFilesOptions {
  readonly stages?: readonly Stage[];
  readonly referenceDate?: string;
  readonly selected?: ReadonlySet<string>;
  readonly changed?: ReadonlySet<string>;
  readonly manifest?: Manifest;
}

/** Runs the check pipeline on a file map. */
export async function checkFiles(files: FileMap, options: CheckFilesOptions = {}): Promise<CheckResult> {
  const manifest = options.manifest ?? manifestOf(files);
  const store = memoryStore(files);
  const layout = { apiFolder: manifest.apiFolder, stripApiPathPrefix: manifest.stripApiPathPrefix };
  const tree = await loadTree(store, { layout });
  return runCheck({
    tree,
    manifest,
    store,
    referenceDate: options.referenceDate ?? '2026-06-01T00:00:00.000Z',
    stages: options.stages ?? DEFAULT_STAGES,
    rules: CHECK_RULES,
    ...(options.selected === undefined ? {} : { selected: options.selected }),
    ...(options.changed === undefined ? {} : { changed: options.changed }),
  });
}

/** The findings of one stage on a file map. */
export async function stageFindings(stage: Stage, files: FileMap, manifest?: Manifest): Promise<readonly Finding[]> {
  return (await checkFiles(files, { stages: [stage], ...(manifest === undefined ? {} : { manifest }) })).findings;
}

/** `rule template file pointer` of each finding, sorted: a compact form for assertions. */
export function brief(findings: readonly Finding[]): string[] {
  return findings
    .map((finding) =>
      [finding.rule, finding.message.template, finding.location.file ?? '', finding.location.pointer ?? ''].join(' '),
    )
    .sort();
}

/** Writes a file map into a directory, creating folders. */
export async function writeFiles(dir: string, files: FileMap): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
}

/** A temporary directory (outside any repository) holding a file map. */
export async function treeDir(files: FileMap): Promise<string> {
  const dir = await tempDir('aspec-check-');
  await writeFiles(dir.path, files);
  return dir.path;
}
