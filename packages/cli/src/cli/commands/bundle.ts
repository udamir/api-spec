/**
 * `aspec bundle [--out-dir dist | --out <file>] [--output render|generator] [--format yaml|json] [--allof merge|keep]
 * [--refs internal|keep-files] [--sourcemap] [--skip-check] [--verify]` (AD §14, dialect tree).
 *
 * Writes `dist/<name>.yaml` (render), `dist/<name>.generator.yaml`, with `--sourcemap` their `.map.json`, and
 * `dist/bundle.json` last, atomically; `--out <file>` writes one output (`--output`, default render) to that file;
 * `--refs keep-files` writes the multi-file entry document (AD §14.4). Nothing is written when an error stops the
 * bundle. Step 1 "check first": the full `check` of the loaded tree (`checkLoadedTree`) runs before anything is
 * bundled; an error or a failed mandatory check stage stops the bundle, and its stages are listed in the coverage as
 * `check/<stage>`. `--skip-check` skips it (previews) and marks the outputs `x-aspec-unchecked`.
 */
import { dirname, posix, relative, resolve, sep } from 'node:path';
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
  type BundleResult,
  type OutputFile,
  type OutputFormat,
  type OutputKind,
} from '../../bundle/index.ts';
import {
  MANIFEST_FILE,
  effectiveLayout,
  loadTree,
  readManifest,
  type Manifest,
  type Tree,
} from '../../layout/index.ts';
import { buildReport, type CoverageEntry, type Finding } from '../../report/index.ts';
import { FsStore, type FileStore } from '../../store/index.ts';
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
function outputSet(result: BundleResult, manifest: Manifest, sourcemap: boolean): OutputFile[] {
  const files: OutputFile[] = [];
  for (const output of result.outputs) {
    files.push({ name: output.file, text: output.text });
    if (sourcemap) files.push({ name: mapFile(manifest.name, output.kind), text: jsonText(output.map) });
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
  bundled: { result: BundleResult; manifest: Manifest },
): Promise<string[]> {
  const { result, manifest } = bundled;
  const [first] = result.outputs;
  if (flags.out !== undefined && first !== undefined) {
    const path = resolve(env.cwd, flags.out);
    await writeSingle(path, first.text);
    if (flags.sourcemap) await writeSingle(mapName(path), jsonText(first.map));
    return [flags.out];
  }
  const files = outputSet(result, manifest, flags.sourcemap);
  await writeOutputSet(resolve(env.cwd, flags.outDir ?? DEFAULT_DIR), files);
  return files.map((file) => file.name);
}

function data(result: BundleResult, written: readonly string[]): Json {
  return {
    checked: result.checked,
    written: [...written],
    outputs: result.outputs.map((output) => ({ kind: output.kind, file: output.file })),
  };
}

async function bundleRun(env: CommandEnv, flags: BundleFlags, loaded: Loaded, hook: CheckHook): Promise<CommandResult> {
  const check = flags.skipCheck ? undefined : await hook(env, loaded);
  const input = {
    tree: loaded.tree,
    manifest: { path: MANIFEST_FILE, bytes: loaded.bytes },
    options: bundleOptions(flags, loaded.manifest),
    ...(check === undefined ? {} : { preCheck: () => Promise.resolve(check.findings) }),
  };
  const result = await bundleTree(input);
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
  hook: CheckHook = checkLoadedTree,
): Promise<CommandResult> {
  if (flags.out !== undefined && flags.outDir !== undefined)
    throw new AspecError('config', { rule: 'IN-006', template: 'conflicting-options', actual: ['--out', '--out-dir'] });
  const loaded = await load(env.cwd);
  if (!('tree' in loaded)) {
    const report = buildReport({ command: 'bundle', arguments: env.arguments, findings: loaded, rules: env.rules });
    return { report };
  }
  return flags.refs === 'keep-files' ? entryRun(env, flags, loaded) : bundleRun(env, flags, loaded, hook);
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

/** The command module with its check stage (`checkLoadedTree` unless a test injects another). */
export function bundleModule(hook: CheckHook = checkLoadedTree): CommandModule {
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
          ctx.action('bundle', (env) => bundleCommand(env, flagsOf(raw), hook));
        });
    },
  };
}

/** `bundle` with the full `check` as its first stage. */
export const register = bundleModule().register;
