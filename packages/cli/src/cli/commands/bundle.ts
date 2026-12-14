/**
 * `aspec bundle [--out-dir dist | --out <file>] [--output render|generator] [--format yaml|json] [--allof merge|keep]
 * [--refs internal|keep-files] [--sourcemap] [--skip-check] [--verify]` (dialect tree).
 *
 * Writes `dist/<name>.yaml` (render), `dist/<name>.generator.yaml`, with `--sourcemap` their `.map.json`, and
 * `dist/bundle.json` last, atomically; `--out <file>` writes one output (`--output`, default render) to that file;
 * `--refs keep-files` writes the multi-file entry document. Nothing is written when an error stops the
 * bundle. Step 1 "check first": the full `check` of the loaded tree (`checkLoadedTree`) runs before anything is
 * bundled; an error or a failed mandatory check stage stops the bundle, and its stages are listed in the coverage as
 * `check/<stage>`. `--skip-check` skips it (previews) and marks the outputs `x-aspec-unchecked`. Step 8 validates each
 * output with the OA rules of the lint engine as well (`engineErrors`, BD-004 exit 4 for a problem the tree does not
 * have). `--out-dir` and `--out` inside a tree folder (the endpoint folder, `schemas/`, `examples/`, `securitySchemes/`,
 * `types/`, `migrations/`) or onto a tree file are refused (IN-006 `output-in-tree`): a bundle never writes the tree.
 */
import { dirname, posix, relative, resolve, sep } from 'node:path';
import { engineErrors } from '../../lint/index.ts';
import { Option, type Command } from 'commander';
import {
  BUNDLE_MANIFEST,
  bundleTree,
  entryDocument,
  jsonText,
  listed,
  mapFile,
  manifestJson,
  verifyBundle,
  writeOutputSet,
  writeSingle,
  type BundleOptions,
  type BundleInput,
  type BundleResult,
  type OutputFile,
  type OutputFormat,
  type OutputKind,
  type OutputLint,
} from '../../bundle/index.ts';
import {
  INVENTORY_FILE,
  MANIFEST_FILE,
  MIGRATIONS_FOLDER,
  ROOT_FILE,
  effectiveLayout,
  loadTree,
  FIXED_FOLDERS,
  readManifest,
  type Manifest,
  type Tree,
} from '../../layout/index.ts';
import {
  CORE_REGISTRY,
  buildReport,
  createFinding,
  type CoverageEntry,
  type Finding,
  type Report,
} from '../../report/index.ts';
import { FsStore, asciiFold, type FileStore } from '../../store/index.ts';
import { AspecError, type Json } from '../../util/index.ts';
import { serializeYaml } from '../../yaml/index.ts';
import type { CliContext, CommandEnv, CommandModule, CommandResult } from '../context.ts';
import { checkLoadedTree, type TreeCheck } from './check.ts';

export interface BundleFlags {
  readonly outDir?: string;
  readonly out?: string;
  readonly output?: OutputKind;
  readonly format: OutputFormat;
  readonly allof: 'merge' | 'keep';
  readonly refs: 'internal' | 'keep-files';
  readonly sourcemap: boolean;
  readonly skipCheck: boolean;
  readonly verify: boolean;
}

const DEFAULT_DIR = 'dist';

export interface Loaded {
  readonly tree: Tree;
  readonly manifest: Manifest;
  readonly store: FileStore;
  readonly bytes: Uint8Array;
}

/** The check stage of the bundle: `checkLoadedTree` in the CLI; tests inject their own. */
export type CheckHook = (env: CommandEnv, loaded: Loaded) => Promise<TreeCheck>;

/** The bundle's hooks: the check stage (step 1) and the output validation with the lint engine (step 8). */
export interface BundleHooks {
  readonly check: CheckHook;
  readonly lint: OutputLint;
}

const HOOKS: BundleHooks = { check: checkLoadedTree, lint: engineErrors };

/** The tree's own files a bundle may never write. */
const TREE_FILES: readonly string[] = [ROOT_FILE, MANIFEST_FILE, INVENTORY_FILE];

/**
 * Whether a repository path (relative, `/`-separated) is a tree folder or file, or inside one, compared after ASCII
 * case folding: on a case-insensitive file system (macOS, Windows) `Schemas/` is `schemas/`.
 */
function inTree(path: string, apiFolder: string): boolean {
  const folded = asciiFold(path);
  const folders = [apiFolder, ...Object.values(FIXED_FOLDERS), MIGRATIONS_FOLDER].map(asciiFold);
  return (
    TREE_FILES.some((file) => asciiFold(file) === folded) ||
    folders.some((folder) => folded === folder || folded.startsWith(`${folder}/`))
  );
}

/**
 * `bundle.dialect: source` (publishing in the source version) is not in this release: IN-006 at the manifest
 * value, nothing bundled (a tree-dialect bundle in its place would publish another version than the manifest asks).
 */
function sourceDialect(env: CommandEnv): Report {
  const finding = createFinding(CORE_REGISTRY.require('IN-006'), {
    template: 'not-available',
    file: MANIFEST_FILE,
    pointer: '/bundle/dialect',
    actual: 'source',
  });
  return buildReport({ command: 'bundle', arguments: env.arguments, findings: [finding], rules: env.rules });
}

/** IN-006 when `--out-dir` or `--out` points into the tree. */
function refuseTreeOutput(env: CommandEnv, flags: BundleFlags, manifest: Manifest): void {
  const apiFolder = effectiveLayout(manifest).apiFolder.value;
  const given: readonly (readonly [string, string | undefined])[] = [
    ['--out-dir', flags.outDir],
    ['--out', flags.out],
  ];
  for (const [option, value] of given) {
    const path = value === undefined ? '' : relative(env.cwd, resolve(env.cwd, value)).split(sep).join('/');
    if (value !== undefined && inTree(path, apiFolder))
      throw new AspecError('config', { rule: 'IN-006', template: 'output-in-tree', actual: [option, value] });
  }
}

/** The manifest and the tree, or the findings that stop the command. */
async function load(cwd: string): Promise<Loaded | readonly Finding[]> {
  const store = new FsStore(cwd);
  const { manifest, findings } = await readManifest(store);
  const bytes = await store.read(MANIFEST_FILE);
  if (manifest === undefined || bytes === undefined) return findings;
  const layout = effectiveLayout(manifest);
  const tree = await loadTree(store, {
    layout: { apiFolder: layout.apiFolder.value, stripApiPathPrefix: layout.stripApiPathPrefix.value },
  });
  return { tree, manifest, store, bytes };
}

function bundleOptions(flags: BundleFlags, manifest: Manifest): BundleOptions {
  const outputs = flags.output === undefined ? manifest.bundle.outputs : [flags.output];
  return {
    name: manifest.name,
    outputs: flags.out === undefined ? outputs : outputs.slice(0, 1),
    allof: flags.allof,
    format: flags.format,
    skipCheck: flags.skipCheck,
    stampSource: manifest.bundle.stampSource,
    stripExtensions: manifest.bundle.stripExtensions,
    sharing: manifest.sharing,
  };
}

function coverage(check: TreeCheck | undefined): readonly CoverageEntry[] {
  return check?.coverage ?? [{ stage: 'check', state: 'blocked', mandatory: false, reason: 'skip-check' }];
}

/** A mandatory check stage that failed leaves the analysis incomplete (exit 6): nothing is published. */
function incomplete(check: TreeCheck | undefined): boolean {
  return (check?.coverage ?? []).some((entry) => entry.mandatory && entry.state === 'failed');
}

function mapName(out: string): string {
  const base = out.replace(/\.(ya?ml|json)$/, '');
  return `${base}.map.json`;
}

/** The files of the output directory: outputs, source maps, then `bundle.json` (renamed last). */
/** An output as the command writes it: its text and, with `--sourcemap`, the text of its source map. */
interface TextOutput {
  readonly kind: OutputKind;
  readonly file: string;
  readonly text: string;
  readonly digest: string;
  readonly mapText?: string;
}

/** A bundle result holding only what the command writes and reports. */
interface Bundled extends Omit<BundleResult, 'outputs' | 'assembled'> {
  readonly outputs: readonly TextOutput[];
}

/**
 * Bundles and keeps only texts: the output documents, the source map objects and the assembled document are released
 * before `--verify` bundles again, so the two runs do not hold two results at once (performance-005).
 */
async function bundledTexts(input: BundleInput, sourcemap: boolean): Promise<Bundled> {
  const { outputs, assembled: _assembled, ...rest } = await bundleTree(input);
  return {
    ...rest,
    outputs: outputs.map((output) => ({
      kind: output.kind,
      file: output.file,
      text: output.text,
      digest: output.digest,
      ...(sourcemap ? { mapText: jsonText(output.map) } : {}),
    })),
  };
}

function outputSet(result: Bundled, manifest: Manifest): OutputFile[] {
  const files: OutputFile[] = [];
  for (const output of result.outputs) {
    files.push({ name: output.file, text: output.text });
    if (output.mapText !== undefined) files.push({ name: mapFile(manifest.name, output.kind), text: output.mapText });
  }
  const listing = {
    name: manifest.name,
    infoVersion: result.infoVersion,
    sourceDigest: `sha256:${result.sourceDigest}`,
    outputs: result.outputs.map((output) => listed(output.kind, { name: output.file, text: output.text })),
    package: manifest.package,
  };
  return [...files, { name: BUNDLE_MANIFEST, text: jsonText(manifestJson(listing)) }];
}

async function write(
  env: CommandEnv,
  flags: BundleFlags,
  bundled: { result: Bundled; manifest: Manifest },
): Promise<string[]> {
  const { result, manifest } = bundled;
  const [first] = result.outputs;
  if (flags.out !== undefined && first !== undefined) {
    const path = resolve(env.cwd, flags.out);
    await writeSingle(path, first.text);
    if (first.mapText !== undefined) await writeSingle(mapName(path), first.mapText);
    return [flags.out];
  }
  const files = outputSet(result, manifest);
  await writeOutputSet(resolve(env.cwd, flags.outDir ?? DEFAULT_DIR), files);
  return files.map((file) => file.name);
}

function data(result: Bundled, written: readonly string[]): Json {
  return {
    checked: result.checked,
    written: [...written],
    outputs: result.outputs.map((output) => ({ kind: output.kind, file: output.file })),
  };
}

async function bundleRun(
  env: CommandEnv,
  flags: BundleFlags,
  loaded: Loaded,
  hooks: BundleHooks,
): Promise<CommandResult> {
  const check = flags.skipCheck ? undefined : await hooks.check(env, loaded);
  const input = {
    tree: loaded.tree,
    manifest: { path: MANIFEST_FILE, bytes: loaded.bytes },
    options: bundleOptions(flags, loaded.manifest),
    outputLint: hooks.lint,
    ...(check === undefined ? {} : { preCheck: () => Promise.resolve(check.findings) }),
  };
  const result = await bundledTexts(input, flags.sourcemap);
  const blocked = result.blocked || incomplete(check);
  const verified = flags.verify && !blocked ? await verifyBundle(input, result) : [];
  const findings = [...result.findings, ...verified];
  const written = blocked || verified.length > 0 ? [] : await write(env, flags, { result, manifest: loaded.manifest });
  const report = buildReport({
    command: 'bundle',
    arguments: env.arguments,
    findings,
    coverage: [...coverage(check)],
    sourceDigest: result.sourceDigest,
    rules: env.rules,
    data: data(result, written),
  });
  return { report };
}

async function entryRun(env: CommandEnv, flags: BundleFlags, loaded: Loaded): Promise<CommandResult> {
  const out = flags.out ?? posix.join(flags.outDir ?? DEFAULT_DIR, `${loaded.manifest.name}.entry.${flags.format}`);
  const path = resolve(env.cwd, out);
  const target = (file: string): string => relative(dirname(path), resolve(env.cwd, file)).split(sep).join('/');
  const document = entryDocument(loaded.tree, target);
  await writeSingle(path, flags.format === 'json' ? jsonText(document) : serializeYaml(document));
  const report = buildReport({ command: 'bundle', arguments: env.arguments, rules: env.rules, data: { entry: out } });
  return { report };
}

/** The `bundle` command body. */
export async function bundleCommand(
  env: CommandEnv,
  flags: BundleFlags,
  hooks: BundleHooks = HOOKS,
): Promise<CommandResult> {
  if (flags.out !== undefined && flags.outDir !== undefined)
    throw new AspecError('config', { rule: 'IN-006', template: 'conflicting-options', actual: ['--out', '--out-dir'] });
  const loaded = await load(env.cwd);
  if (!('tree' in loaded)) {
    const report = buildReport({ command: 'bundle', arguments: env.arguments, findings: loaded, rules: env.rules });
    return { report };
  }
  refuseTreeOutput(env, flags, loaded.manifest);
  if (loaded.manifest.bundle.dialect === 'source') return { report: sourceDialect(env) };
  return flags.refs === 'keep-files' ? entryRun(env, flags, loaded) : bundleRun(env, flags, loaded, hooks);
}

interface RawFlags {
  readonly outDir?: string;
  readonly out?: string;
  readonly output?: OutputKind;
  readonly format: OutputFormat;
  readonly allof: 'merge' | 'keep';
  readonly refs: 'internal' | 'keep-files';
  readonly sourcemap?: boolean;
  readonly skipCheck?: boolean;
  readonly verify?: boolean;
}

function flagsOf(raw: RawFlags): BundleFlags {
  return {
    ...(raw.outDir === undefined ? {} : { outDir: raw.outDir }),
    ...(raw.out === undefined ? {} : { out: raw.out }),
    ...(raw.output === undefined ? {} : { output: raw.output }),
    format: raw.format,
    allof: raw.allof,
    refs: raw.refs,
    sourcemap: raw.sourcemap === true,
    skipCheck: raw.skipCheck === true,
    verify: raw.verify === true,
  };
}

/** The command module with its check stage (`checkLoadedTree`) and output lint (`engineErrors`) unless a test injects others. */
export function bundleModule(hook: CheckHook = checkLoadedTree, lint: OutputLint = engineErrors): CommandModule {
  return {
    register(program: Command, ctx: CliContext): void {
      program
        .command('bundle')
        .description('build the render and generator bundles of the tree (dist/), atomically')
        .option('--out-dir <dir>', 'output directory (default dist)')
        .option('--out <file>', 'write one output to this file')
        .addOption(new Option('--output <name>', 'only this output').choices(['render', 'generator']))
        .addOption(new Option('--format <format>', 'output format').choices(['yaml', 'json']).default('yaml'))
        .addOption(
          new Option('--allof <mode>', 'render output: merge allOf or keep it')
            .choices(['merge', 'keep'])
            .default('merge'),
        )
        .addOption(
          new Option('--refs <mode>', 'internal references, or a multi-file entry document')
            .choices(['internal', 'keep-files'])
            .default('internal'),
        )
        .option('--sourcemap', 'write <name>.map.json source maps')
        .option('--skip-check', 'bundle without the check stage (previews only; marked x-aspec-unchecked)')
        .option('--verify', 'bundle twice and compare the bytes (BD-005)')
        .action((raw: RawFlags) => {
          ctx.action('bundle', (env) => bundleCommand(env, flagsOf(raw), { check: hook, lint }));
        });
    },
  };
}

/** `bundle` with the full `check` as its first stage. */
export const register = bundleModule().register;
