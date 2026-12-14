/**
 * The bundle pipeline (dialect tree): check first (the tree's own load findings, unresolved file references,
 * and the injected `check` hook), unwrap and assemble with the bundle's component names, hoist marked inline schemas,
 * remove tree-only data, then per output: generator form, or the render form (allof-merge, exclusions dropped, positions
 * filtered); stamp, canonical order, validation (BD-004), serialization and the source map. Pure: the caller writes.
 */
import { assemble, type OriginIndex } from '../assemble/index.ts';
import {
  composeFindings,
  dropExclusions,
  filterByPosition,
  flattenedHierarchies,
  generatorForm,
  mergeDocument,
  BD_RULES,
} from '../compose/index.ts';
import { buildGraph, referenceLoops } from '../graph/index.ts';
import type { SharingMode, Tree } from '../layout/index.ts';
import { order } from '../normalize/index.ts';
import { CORE_REGISTRY, createFinding, createRuleRegistry, type Finding } from '../report/index.ts';
import { digestFiles, type FileEntry } from '../store/index.ts';
import { getProp, isJsonObject, isString, sha256, type Json, type JsonObject } from '../util/index.ts';
import { serializeYaml } from '../yaml/index.ts';
import { hoistMarkers, type MarkerVariants } from './hoist.ts';
import { bundleComponents } from './names.ts';
import { jsonText } from './output.ts';
import { lookupSourceMap, renamedComponents, sourceMap, type Lineage, type SourceMap } from './sourcemap.ts';
import { shareBundleSchemas } from './share.ts';
import { stripTreeOnly } from './strip.ts';
import { validateOutput } from './validate.ts';

export type OutputKind = 'render' | 'generator';
export type OutputFormat = 'yaml' | 'json';

export interface BundleOptions {
  /** API name (manifest `name`): output file names */
  readonly name: string;
  readonly outputs: readonly OutputKind[];
  /** `merge`: the render output merges `allOf` and projections; `keep`: it keeps them like the generator output */
  readonly allof: 'merge' | 'keep';
  readonly format: OutputFormat;
  /** `--skip-check`: no check stage; outputs carry `x-aspec-unchecked: true` */
  readonly skipCheck: boolean;
  /** `bundle.stampSource`: `info.x-aspec-source` is the source digest */
  readonly stampSource: boolean;
  /** `bundle.stripExtensions` */
  readonly stripExtensions: readonly string[];
  readonly sharing?: SharingMode;
}

/**
 * The check stage `bundle` runs first: the CLI wires `check` here, in place of `builtinCheck`; its
 * errors stop the bundle.
 */
export type PreCheck = (tree: Tree) => Promise<readonly Finding[]>;

/** An error-level problem of the lint engine on a document (`rule`: the aspec rule, `code`: the engine's rule). */
export interface LintProblem {
  readonly rule: string;
  readonly code: string;
  readonly pointer: string;
}

/**
 * The OA rules of the lint engine on a document, wired by the CLI (`lint`'s `engineErrors`). An
 * output problem whose engine rule the assembled document does not break is BD-004: the tree passed, its bundle did not.
 */
export type OutputLint = (document: JsonObject) => Promise<readonly LintProblem[]>;

export interface BundledOutput {
  readonly kind: OutputKind;
  readonly file: string;
  readonly text: string;
  readonly document: JsonObject;
  readonly map: SourceMap;
  /**
   * SHA-256 of the document's JSON text (member order kept): the serialized text is a function of it, so `--verify`
   * compares this digest instead of serializing the second run's output again
   */
  readonly digest: string;
}

export interface BundleResult {
  readonly outputs: readonly BundledOutput[];
  readonly findings: readonly Finding[];
  /** SHA-256 of the tree files and the manifest */
  readonly sourceDigest: string;
  readonly infoVersion: string;
  /** Whether the check ran (no `--skip-check`) */
  readonly checked: boolean;
  /** Whether an error stops the bundle: nothing may be written */
  readonly blocked: boolean;
  /**
   * The assembled document every output is normalized from: references to components, marked inline schemas hoisted,
   * tree-only data removed, projections still a `$ref` with siblings. Absent when the check stage stops the bundle.
   */
  readonly assembled?: JsonObject;
}

export interface BundleInput {
  readonly tree: Tree;
  /** Manifest bytes, part of the source digest */
  readonly manifest?: FileEntry;
  readonly options: BundleOptions;
  readonly preCheck?: PreCheck;
  /** Validation of the outputs with the lint engine's OA rules (structural validation only without it) */
  readonly outputLint?: OutputLint;
}

const BD = createRuleRegistry(BD_RULES);

/**
 * RF-002 `loop` for every chain of `$ref`-only nodes that leads back to itself: the bundle cannot resolve it, so it is
 * reported even with `--skip-check` (the wired check reports the same finding from its references stage).
 */
export function loopFindings(tree: Tree): Finding[] {
  return referenceLoops(buildGraph(tree)).map((loop) =>
    createFinding(CORE_REGISTRY.require('RF-002'), {
      template: 'loop',
      file: loop.first.from,
      pointer: loop.first.pointer,
      actual: loop.first.ref,
      related: loop.edges.slice(1).map((edge) => ({ file: edge.from, pointer: edge.pointer, role: 'loop-member' })),
    }),
  );
}

/** The check stage built into `bundle`: load errors of the tree, references to missing files and reference loops. */
export function builtinCheck(tree: Tree): Finding[] {
  const missing = buildGraph(tree)
    .edges.filter((edge) => edge.problem === 'missing-file')
    .map((edge) =>
      createFinding(CORE_REGISTRY.require('RT-002'), {
        template: 'file-missing',
        file: edge.from,
        pointer: edge.pointer,
        actual: edge.ref,
      }),
    );
  return [...tree.findings.filter((finding) => finding.level === 'E'), ...missing, ...loopFindings(tree)];
}

/** The source digest: every tree file plus the manifest. */
export function sourceDigestOf(tree: Tree, manifest?: FileEntry): string {
  const files: FileEntry[] = [...tree.files.values()].map((file) => ({ path: file.path, bytes: file.bytes }));
  return digestFiles(manifest === undefined ? files : [...files, manifest]);
}

interface Prepared {
  readonly clean: JsonObject;
  readonly lineage: Omit<Lineage, 'renamed'>;
  readonly variants: readonly MarkerVariants[];
  readonly infoVersion: string;
  /** The render merge of `clean`, once computed */
  readonly memo: { merged?: Merged };
}

interface Merged {
  readonly document: JsonObject;
  readonly findings: Finding[];
}

function prepare(tree: Tree, stripExtensions: readonly string[]): Prepared {
  const components = bundleComponents(tree);
  const assembled = assemble(tree, { components });
  const hoisted = hoistMarkers({
    document: assembled.document,
    origins: assembled.origins,
    tree,
    taken: new Set(components.byName.keys()),
  });
  const info = getProp(assembled.document, 'info');
  const version = isJsonObject(info) ? getProp(info, 'version') : undefined;
  return {
    clean: stripTreeOnly(hoisted.document, stripExtensions),
    lineage: { pre: hoisted.document, relocations: hoisted.relocations, origins: assembled.origins },
    variants: hoisted.variants,
    infoVersion: isString(version) ? version : '',
    memo: {},
  };
}

/**
 * The preparation and render merge `check`'s composition stage made of a tree, handed once to the bundle of the same
 * tree (`bundle` checks first), so a bundle prepares and merges once instead of twice (performance-005). `--verify`
 * never takes it: its second run prepares and merges anew.
 */
const PREPARED = new WeakMap<Tree, { readonly strip: string; readonly prepared: Prepared }>();

function takePrepared(tree: Tree, stripExtensions: readonly string[]): Prepared {
  const known = PREPARED.get(tree);
  PREPARED.delete(tree);
  return known?.strip === JSON.stringify(stripExtensions) ? known.prepared : prepare(tree, stripExtensions);
}

/** The origin of a pointer of the prepared document. */
function preOrigin(lineage: Omit<Lineage, 'renamed'>, pointer: string): ReturnType<OriginIndex['lookup']> {
  for (const [prefix, source] of lineage.relocations)
    if (pointer === prefix || pointer.startsWith(`${prefix}/`))
      return lineage.origins.lookup(`${source}${pointer.slice(prefix.length)}`);
  return lineage.origins.lookup(pointer);
}

interface Normalized {
  readonly document: JsonObject;
  readonly renamed: ReadonlyMap<string, string>;
  readonly findings: readonly Finding[];
}

function merged(prepared: Prepared): Merged {
  prepared.memo.merged ??= merge(prepared);
  return prepared.memo.merged;
}

function merge(prepared: Prepared): Merged {
  const result = mergeDocument(prepared.clean);
  const findings = composeFindings({
    issues: result.issues,
    hierarchies: flattenedHierarchies(prepared.clean),
    locate: (pointer) => preOrigin(prepared.lineage, pointer),
  });
  return { document: result.document, findings };
}

/**
 * `check`'s composition stage: the BD-001..BD-003 findings the render bundle reports, from the same
 * assembly and merge, located at the same tree places (so `bundle` can drop the ones its check stage already reported).
 */
export function compositionFindings(tree: Tree, stripExtensions: readonly string[]): Finding[] {
  const prepared = prepare(tree, stripExtensions);
  PREPARED.set(tree, { strip: JSON.stringify(stripExtensions), prepared });
  return merged(prepared).findings;
}

function renderForm(prepared: Prepared): Normalized {
  const { document, findings } = merged(prepared);
  const positions = filterByPosition(dropExclusions(document));
  return { document: positions.document, renamed: renamedComponents(positions.splits), findings };
}

function normalized(prepared: Prepared, kind: OutputKind, options: BundleOptions): Normalized {
  if (kind === 'render' && options.allof === 'merge') return renderForm(prepared);
  return { document: generatorForm(prepared.clean), renamed: new Map(), findings: [] };
}

function factored(normal: Normalized, options: BundleOptions) {
  return options.sharing === 'shared'
    ? shareBundleSchemas(normal.document)
    : { document: normal.document, extracted: new Map<string, string>() };
}

function stamped(document: JsonObject, options: BundleOptions, digest: string): JsonObject {
  if (!options.skipCheck && !options.stampSource) return document;
  const info = getProp(document, 'info');
  return {
    ...document,
    info: {
      ...(isJsonObject(info) ? info : {}),
      ...(options.stampSource ? { 'x-aspec-source': `sha256:${digest}` } : {}),
      ...(options.skipCheck ? { 'x-aspec-unchecked': true } : {}),
    },
  };
}

function canonical(document: JsonObject): JsonObject {
  const ordered = order(document, 'openapi');
  /* v8 ignore next -- ordering keeps an object an object */
  return isJsonObject(ordered) ? ordered : document;
}

/** The file name of an output: `<name>.yaml`, `<name>.generator.yaml` (or `.json`). */
export function outputFile(name: string, kind: OutputKind, format: OutputFormat): string {
  return `${name}${kind === 'generator' ? '.generator' : ''}.${format}`;
}

/** The file name of an output's source map: `<name>.map.json`, `<name>.generator.map.json`. */
export function mapFile(name: string, kind: OutputKind): string {
  return `${name}${kind === 'generator' ? '.generator' : ''}.map.json`;
}

function serialize(document: Json, format: OutputFormat): string {
  return format === 'json' ? jsonText(document) : serializeYaml(document);
}

/** A finding location: the tree origin, or the document pointer when there is none. */
function located(origin: { readonly file: string; readonly pointer: string } | undefined, pointer: string) {
  return origin === undefined ? { pointer } : { file: origin.file, pointer: origin.pointer };
}

function outputFindings(document: JsonObject, mapOf: () => SourceMap): Finding[] {
  return validateOutput(document).map((problem) =>
    createFinding(BD.require('BD-004'), {
      template: problem.template,
      ...located(lookupSourceMap(mapOf(), problem.pointer), problem.pointer),
      actual: { output: mapOf().output, pointer: problem.pointer },
    }),
  );
}

function variantFindings(prepared: Prepared): Finding[] {
  return prepared.variants.map((variant) =>
    createFinding(BD.require('BD-006'), {
      template: 'variants',
      ...located(preOrigin(prepared.lineage, variant.pointer), variant.pointer),
      actual: { marker: variant.marker, names: [...variant.names] },
    }),
  );
}

interface OutputContext {
  readonly options: BundleOptions;
  readonly digest: string;
}

/** The digest `--verify` compares: SHA-256 of the document's JSON text, member order kept. */
function documentDigest(document: JsonObject): string {
  return sha256(JSON.stringify(document));
}

/** An output document as it is serialized: stamped, in canonical order. */
function outputDocument(document: JsonObject, context: OutputContext): JsonObject {
  return canonical(stamped(document, context.options, context.digest));
}

function bundleOutput(
  prepared: Prepared,
  kind: OutputKind,
  context: { readonly options: BundleOptions; readonly digest: string },
): { readonly output: BundledOutput; readonly findings: readonly Finding[] } {
  const { options, digest } = context;
  const normal = normalized(prepared, kind, options);
  const shared = factored(normal, context.options);
  const document = outputDocument(shared.document, context);
  const file = outputFile(options.name, kind, options.format);
  const lineage = {
    ...prepared.lineage,
    renamed: normal.renamed,
    extracted: shared.extracted,
  };
  // built on first use (a located finding or --sourcemap): on a large tree a map holds a pointer for every node
  let built: SourceMap | undefined;
  const mapOf = (): SourceMap => (built ??= sourceMap({ output: document, lineage, file, sourceDigest: digest }));
  const findings = [...normal.findings, ...outputFindings(document, mapOf)];
  const text = serialize(document, options.format);
  const output: BundledOutput = {
    kind,
    file,
    text,
    document,
    digest: documentDigest(document),
    get map() {
      return mapOf();
    },
  };
  return { output, findings };
}

/** BD-004 for the engine problems of each output whose engine rule the assembled document does not break. */
async function lintFindings(
  lint: OutputLint | undefined,
  assembled: JsonObject,
  outputs: readonly BundledOutput[],
): Promise<Finding[]> {
  if (lint === undefined) return [];
  const known = new Set((await lint(assembled)).map((problem) => problem.code));
  const findings: Finding[] = [];
  for (const output of outputs)
    for (const problem of await lint(output.document))
      if (!known.has(problem.code))
        findings.push(
          createFinding(BD.require('BD-004'), {
            template: 'lint',
            ...located(lookupSourceMap(output.map, problem.pointer), problem.pointer),
            actual: { output: output.file, pointer: problem.pointer, rule: problem.rule, engineRule: problem.code },
          }),
        );
  return findings;
}

/**
 * The wired check replaces the built-in stage (it reports load errors, missing files and reference loops itself);
 * `--skip-check` still stops at a reference loop, which no output can hold.
 */
async function checkStage(input: BundleInput): Promise<readonly Finding[]> {
  if (input.options.skipCheck) return loopFindings(input.tree);
  return input.preCheck === undefined ? builtinCheck(input.tree) : await input.preCheck(input.tree);
}

/** The bundle's own findings, without those its check stage already reported at the same place. */
function unreported(findings: readonly Finding[], checks: readonly Finding[]): Finding[] {
  const reported = new Set(checks.map((finding) => finding.id));
  return findings.filter((finding) => !reported.has(finding.id));
}

function isError(finding: Finding): boolean {
  return finding.level === 'E';
}

/** Bundles a tree into its outputs (nothing is written). */
export async function bundleTree(input: BundleInput): Promise<BundleResult> {
  const digest = sourceDigestOf(input.tree, input.manifest);
  const checks = await checkStage(input);
  const checked = !input.options.skipCheck;
  if (checks.some(isError))
    return { outputs: [], findings: checks, sourceDigest: digest, infoVersion: '', checked, blocked: true };
  const prepared = takePrepared(input.tree, input.options.stripExtensions);
  const results = input.options.outputs.map((kind) => bundleOutput(prepared, kind, { options: input.options, digest }));
  const outputs = results.map((result) => result.output);
  const linted = await lintFindings(input.outputLint, prepared.clean, outputs);
  const own = [...variantFindings(prepared), ...results.flatMap((result) => result.findings), ...linted];
  const findings = [...checks, ...unreported(own, checks)];
  return {
    outputs,
    findings,
    sourceDigest: digest,
    infoVersion: prepared.infoVersion,
    checked,
    blocked: findings.some(isError),
    assembled: prepared.clean,
  };
}

/** An output's findings, for their levels only: BD-004 problems are not located (that needs the source map). */
function outputLevels(
  prepared: Prepared,
  kind: OutputKind,
  context: { readonly options: BundleOptions; readonly digest: string },
): Finding[] {
  const normal = normalized(prepared, kind, context.options);
  const shared = factored(normal, context.options);
  const document = outputDocument(shared.document, context);
  const problems = validateOutput(document).map((problem) =>
    createFinding(BD.require('BD-004'), { template: problem.template, pointer: problem.pointer }),
  );
  return [...normal.findings, ...problems];
}

/**
 * `bundleTree`'s `blocked` and `assembled` without the outputs: nothing is serialized and no source map is built (a
 * changelog models every merged commit and needs only these two). The same stages run in the same order; only the
 * location of BD-004 findings is skipped, which no level depends on.
 */
export async function bundleState(input: BundleInput): Promise<Pick<BundleResult, 'blocked' | 'assembled'>> {
  const digest = sourceDigestOf(input.tree, input.manifest);
  const checks = await checkStage(input);
  if (checks.some(isError)) return { blocked: true };
  const prepared = prepare(input.tree, input.options.stripExtensions);
  const own = input.options.outputs.flatMap((kind) => outputLevels(prepared, kind, { options: input.options, digest }));
  return { blocked: [...variantFindings(prepared), ...own].some(isError), assembled: prepared.clean };
}

/**
 * `--verify` (BD-005): bundles again and compares every output. The second run repeats every stage that decides the
 * bytes (source digest, assembly, hoisting, the merge, normalization, stamping, canonical order) one output at a time
 * and compares the digest of its document's JSON text (member order kept) with the first run's: the pinned serializer
 * writes equal documents to equal bytes, so this is the byte comparison without serializing again. It builds no source
 * map and runs neither the check stage (its findings are the first run's) nor validation, which decide no byte
 * (performance-005: the 20,000-file profile's peak was 1.8-2.1 GB with two whole runs, over the 2 GiB memory target).
 */
export function verifyBundle(
  input: BundleInput,
  first: { readonly outputs: readonly Pick<BundledOutput, 'kind' | 'file' | 'digest'>[] },
): Promise<Finding[]> {
  const context = { options: input.options, digest: sourceDigestOf(input.tree, input.manifest) };
  const prepared = prepare(input.tree, input.options.stripExtensions);
  const differs = first.outputs.filter((output) => {
    const normal = normalized(prepared, output.kind, input.options);
    return documentDigest(outputDocument(factored(normal, input.options).document, context)) !== output.digest;
  });
  return Promise.resolve(
    differs.map((output) =>
      createFinding(BD.require('BD-005'), { template: 'differs', actual: { file: output.file } }),
    ),
  );
}
