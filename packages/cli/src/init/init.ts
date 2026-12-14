/**
 * `aspec init`: refuse an existing tree, load and snapshot the input, convert it to 3.1, plan the tree by mode,
 * add the version layer, prove the round trip, write everything in one journaled transaction with the repository setup,
 * and report the planned changes, the placement and the statistics. Without an input, an empty tree.
 */
import { mkdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import type { PlannedChange } from '../compare/index.ts';
import {
  DEFAULT_LAYOUT,
  MANIFEST_FILE,
  MIGRATIONS_FOLDER,
  ROOT_FILE,
  normalizeFolder,
  parseManifest,
  type Layout,
} from '../layout/index.ts';
import { writeCanonical } from '../normalize/index.ts';
import type { Finding, PlannedOperation } from '../report/index.ts';
import { FsStore, byteLength, type FileStore } from '../store/index.ts';
import {
  recoverTransactions,
  recoveryFindings,
  runTransaction,
  type OverlayStore,
  type TransactionResult,
} from '../txn/index.ts';
import { getObject, getString, type JsonObject } from '../util/index.ts';
import { convert30, type Conversion } from './convert/convert30.ts';
import { loadEntityCatalog, loadEntityDecisions } from './entity-catalog.ts';
import { caseCollisionFindings } from './collisions.ts';
import { treeExistsFindings } from './existing.ts';
import { InitStop, initFinding, stopOnErrors } from './findings.ts';
import { runInitGate, type InitGateResult } from './gate.ts';
import { loadInput, type LoadedInput } from './input/load.ts';
import { kebabName, type InitOptions } from './options.ts';
import { planImport, type ImportPlan } from './plan/plan.ts';
import { initReportData } from './report.ts';
import { repositorySetup } from './repository.ts';
import { manifestText } from './setup.ts';
import { locateInput } from './source.ts';

export interface InitResult {
  readonly findings: readonly Finding[];
  readonly data: JsonObject;
  readonly plan: readonly PlannedOperation[];
}

export const GITKEEP = `${MIGRATIONS_FOLDER}/.gitkeep`;

function layoutOf(options: InitOptions): Layout {
  return {
    apiFolder: options.apiFolder === undefined ? DEFAULT_LAYOUT.apiFolder : normalizeFolder(options.apiFolder),
    stripApiPathPrefix: options.stripApiPathPrefix ?? '',
  };
}

interface Converted {
  readonly doc: JsonObject;
  readonly conversions: readonly Conversion[];
  readonly findings: readonly Finding[];
}

function convertInput(loaded: LoadedInput, options: InitOptions): Converted {
  if (loaded.dialect === '3.1') return { doc: loaded.doc, conversions: [], findings: [] };
  return convert30(loaded.doc, { keepSiblings: options.refSiblings === 'keep', locate: loaded.locate });
}

function conversionChanges(conversions: readonly Conversion[]): PlannedChange[] {
  return conversions.map((conversion): PlannedChange => ({ type: 'conversion', ...conversion }));
}

function conversionSummary(loaded: LoadedInput, conversions: readonly Conversion[]): Finding[] {
  if (conversions.length === 0) return [];
  const byRule: Record<string, number> = {};
  for (const conversion of conversions) byRule[conversion.rule] = (byRule[conversion.rule] ?? 0) + 1;
  return [
    initFinding('IT-004', {
      template: 'converted',
      vars: { count: conversions.length },
      actual: { source: loaded.version, byRule },
    }),
  ];
}

function manifestFor(
  options: InitOptions,
  init: { input: string; sourceDialect: string } | undefined,
  title: string | undefined,
) {
  const name = options.name ?? kebabName(title ?? 'api');
  const text = manifestText({
    name,
    mode: options.mode,
    ...(options.apiFolder === undefined ? {} : { apiFolder: options.apiFolder }),
    ...(options.stripApiPathPrefix === undefined ? {} : { stripApiPathPrefix: options.stripApiPathPrefix }),
    ...(init === undefined ? {} : { init }),
  });
  const parsed = parseManifest(new TextEncoder().encode(text));
  stopOnErrors(parsed.findings);
  return text;
}

function serialize(plan: ImportPlan): Map<string, string> {
  return new Map([...plan.files].map(([path, file]) => [path, writeCanonical(file.value, file.kind)]));
}

interface Staged {
  readonly tree: ReadonlyMap<string, string>;
  readonly manifest: string;
}

async function transaction(
  options: InitOptions,
  staged: Staged,
  gate: InitGateResult | undefined,
): Promise<TransactionResult> {
  const base: FileStore = new FsStore(options.out);
  const setup = await repositorySetup(base, options, layoutOf(options));
  if (!options.dryRun) await mkdir(options.out, { recursive: true });
  return runTransaction({
    root: options.out,
    command: 'init',
    mode: 'planned',
    base,
    write: !options.dryRun,
    atomicLargeTrees: true,
    stage: async (overlay: OverlayStore) => {
      for (const [path, text] of [
        ...staged.tree,
        [MANIFEST_FILE, staged.manifest] as const,
        [GITKEEP, ''] as const,
        ...setup,
      ])
        await overlay.write(path, text);
    },
    gate: async () => (gate === undefined || gate.ok ? { ok: true } : { ok: false, findings: gate.findings }),
  });
}

function planned(result: TransactionResult): PlannedOperation[] {
  return result.plan.map((item) => ({
    id: item.path,
    action: item.action,
    path: item.path,
    ...Object.fromEntries(
      Object.entries({ before: item.before, after: item.after }).filter(([, hash]) => hash !== null),
    ),
    resolves: [],
  }));
}

async function importInput(options: InitOptions, input: string): Promise<InitResult> {
  const location = locateInput(input, options, {
    allowRemote: options.allowRemote,
    fetchText: options.fetchText ?? fetchText,
  });
  const loaded = await loadInput({
    source: location.source,
    entry: location.entry,
    convert: options.convert,
    strict: options.dialectCheck === 'strict',
  });
  const converted = convertInput(loaded, options);
  const catalog =
    options.entityCatalog === undefined
      ? undefined
      : await loadEntityCatalog(resolve(options.cwd, options.entityCatalog));
  const decisions =
    options.inferDecisions === undefined
      ? undefined
      : await loadEntityDecisions(resolve(options.cwd, options.inferDecisions));
  const plan = planImport(converted.doc, {
    ...(catalog === undefined ? {} : { catalog }),
    ...(decisions === undefined ? {} : { decisions }),
    ...(options.infer === true && { infer: true }),
    mode: options.mode,
    localTypes: options.localTypes,
    extract: options.extractInline,
    dropUnused: options.dropUnused,
    operationIds: options.operationIds,
    nameMap: options.nameMap,
    layout: layoutOf(options),
    provenance: { input: location.recorded, version: loaded.version },
  });
  const tree = serialize(plan);
  stopOnErrors(caseCollisionFindings(tree.keys()));
  const changes = [...conversionChanges(converted.conversions), ...plan.changes];
  const gate = await runInitGate({ files: tree, layout: layoutOf(options), before: loaded.doc, planned: changes });
  const title = getString(getObject(converted.doc, 'info') ?? {}, 'title');
  const manifest = manifestFor(options, { input: location.recorded, sourceDialect: loaded.dialect }, title);
  const result = await transaction(options, { tree, manifest }, gate);
  const findings = [
    ...loaded.findings,
    ...converted.findings,
    ...conversionSummary(loaded, converted.conversions),
    ...plan.findings,
  ];
  return {
    findings: [...findings, ...result.findings],
    data: initReportData({ options, loaded, plan, changes, tree, gate, status: result.status }),
    plan: planned(result),
  };
}

async function emptyTree(options: InitOptions): Promise<InitResult> {
  if (options.name === undefined)
    throw new InitStop([
      initFinding('IN-006', { template: 'invalid-option', actual: '--name is required without an input' }),
    ]);
  const root: JsonObject = { openapi: '3.1.0', info: { title: options.name, version: '0.1.0' }, paths: {} };
  const tree = new Map([[ROOT_FILE, writeCanonical(root, 'openapi')]]);
  const result = await transaction(options, { tree, manifest: manifestFor(options, undefined, undefined) }, undefined);
  const bytes = [...tree.values()].reduce((sum, text) => sum + byteLength(text), 0);
  return {
    findings: result.findings,
    data: {
      mode: options.mode,
      input: null,
      status: result.status,
      files: [...tree.keys()],
      statistics: { endpoints: 0, files: tree.size, bytes },
    },
    plan: planned(result),
  };
}

/** The default fetch of remote references (`--allow-remote`). */
export async function fetchText(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

/** Runs `init`; a blocking finding of any step ends it with those findings and nothing written. */
export async function runInit(options: InitOptions): Promise<InitResult> {
  // an interrupted init is rolled back first: its half-written files are not an existing tree
  const recovered = recoveryFindings(await recoverTransactions(options.out));
  const result = await initSteps(options);
  return recovered.length === 0 ? result : { ...result, findings: [...recovered, ...result.findings] };
}

/** The input's path relative to the output folder (`/`-separated), when it is a local file. */
function inputPath(options: InitOptions): string | undefined {
  if (options.input === undefined) return undefined;
  return relative(options.out, resolve(options.cwd, options.input)).split(sep).join('/');
}

async function initSteps(options: InitOptions): Promise<InitResult> {
  try {
    const exists = await treeExistsFindings(new FsStore(options.out), layoutOf(options).apiFolder, inputPath(options));
    stopOnErrors(exists);
    return options.input === undefined ? await emptyTree(options) : await importInput(options, options.input);
  } catch (error) {
    if (!(error instanceof InitStop)) throw error;
    return { findings: error.findings, data: { status: 'refused' }, plan: [] };
  }
}
