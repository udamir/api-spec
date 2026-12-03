/**
 * The migration gate (AD §11.4 mode `migration`; MCD §8.1 step 6): no existing endpoint may change in a breaking way
 * (RV-006, the classifier on the effective models of the base and the result; an endpoint may be removed only once it
 * is deprecated and has a successor), then `check` on the result: a blocking finding the base did not have stops apply.
 * Findings in files the migration wrote point to the change that wrote the node (`location.change`).
 */
import { assemble, type Assembled } from '../assemble/index.ts';
import { buildModel, classifyEndpoints, type EndpointChanges } from '../compare/index.ts';
import { loadTree, type Layout, type Manifest, type ParseCache, type Tree } from '../layout/index.ts';
import { runCheck, type Stage } from '../lint/index.ts';
import { createFinding, type ChangeRef, type Finding, type RuleRegistry } from '../report/index.ts';
import { MemoryStore, type FileStore } from '../store/index.ts';
import { getProp, isJsonObject, isString, optional, parsePointer, type Json } from '../util/index.ts';
import type { ChangeOrigin } from './engine.ts';
import type { ExpectedOk } from './expected.ts';
import { MIGRATE_REGISTRY } from './rules.ts';

/** Stages the gate leaves out: they check the migration against the tree the gate is building. */
const OWN_STAGES: ReadonlySet<string> = new Set(['migration-files', 'recorded-changes', 'migration-rules', 'history']);

export interface GateCheck {
  readonly manifest: Manifest;
  readonly stages: readonly Stage[];
  readonly rules: RuleRegistry;
  readonly referenceDate: string;
}

export interface GateInput {
  readonly expected: ExpectedOk;
  readonly layout: Layout;
  readonly tag: string;
  /** `check` on the result; without it only RV-006 gates */
  readonly check?: GateCheck;
}

export interface GateResult {
  /** Findings that stop apply */
  readonly blocking: readonly Finding[];
  /** Every finding of the result's check (with changes attached) */
  readonly findings: readonly Finding[];
  /** The classified endpoint changes */
  readonly endpoints: readonly EndpointChanges[];
}

/** A tree loaded from expected files. */
export async function treeOfFiles(
  files: ReadonlyMap<string, Uint8Array>,
  layout: Layout,
  cache?: ParseCache,
): Promise<Tree> {
  return loadTree(storeOfFiles(files), { layout, ...optional('cache', cache) });
}

export function storeOfFiles(files: ReadonlyMap<string, Uint8Array>): FileStore {
  return new MemoryStore(Object.fromEntries(files));
}

function member(tree: Tree, file: string, key: string): Json | undefined {
  /* v8 ignore next -- called with files of the tree */
  const value = tree.files.get(file)?.value ?? null;
  return isJsonObject(value) ? getProp(value, key) : undefined;
}

/** An endpoint names `file`'s endpoint as the one it supersedes (at the base: apply drops links to removed endpoints). */
function successorOf(trees: { base: Tree; result: Tree }, file: string): boolean {
  const id = trees.base.files.get(file)?.name;
  const paths = [...trees.base.files.keys()];
  return paths.some((path) => id !== undefined && member(trees.base, path, 'x-aspec-supersedes') === id);
}

/** AD §9.6: an endpoint may go once it is deprecated and has a successor. */
function removalAllowed(trees: { base: Tree; result: Tree }, file: string): boolean {
  const deprecated = member(trees.base, file, 'deprecated') === true;
  return deprecated && (isString(member(trees.base, file, 'x-aspec-superseded-by')) || successorOf(trees, file));
}

function breakingFindings(
  trees: { base: Tree; result: Tree },
  assembled: { before: Assembled; after: Assembled },
  endpoints: readonly EndpointChanges[],
): Finding[] {
  const before = assembled.before.operations;
  const after = assembled.after.operations;
  return endpoints.flatMap((item) => {
    /* v8 ignore next -- a classified route is an operation of one of the two models */
    const file = (after.get(item.route) ?? before.get(item.route))?.file ?? '';
    const removed = item.status === 'removed';
    if (removed ? removalAllowed(trees, file) : item.class !== 'breaking') return [];
    const breaking = item.changes.filter((change) => change.class === 'breaking');
    return [
      createFinding(MIGRATE_REGISTRY.require('RV-006'), {
        template: 'breaking',
        file,
        pointer: '',
        context: { route: item.route, ...optional('endpoint', item.operationId) },
        actual: {
          status: item.status,
          changes: breaking.map((change) => ({ pointer: change.pointer, keyword: change.keyword, rule: change.rule })),
        },
      }),
    ];
  });
}

/** The change that wrote the node at a file pointer (or its nearest written ancestor). */
export function changeAt(
  origins: readonly ChangeOrigin[],
  at: { readonly file: string; readonly pointer: string; readonly version?: string },
): ChangeRef | undefined {
  const content = contentSegments(at.pointer, at.version);
  let best: ChangeOrigin | undefined;
  let depth = -1;
  for (const origin of origins) {
    const written = origin.file === at.file ? writtenDepth(origin.pointer, content) : -1;
    if (written >= 0 && written >= depth) {
      best = origin;
      depth = written;
    }
  }
  return best?.change;
}

/** The segments of a file pointer under the content root (the version segment of a model file dropped). */
function contentSegments(pointer: string, version: string | undefined): readonly string[] {
  /* v8 ignore next -- finding pointers are JSON Pointers */
  const segments = parsePointer(pointer) ?? [];
  return version !== undefined && segments[0] === version ? segments.slice(1) : segments;
}

/** The depth of a written node when `content` is at or below it, else -1. */
function writtenDepth(pointer: string, content: readonly string[]): number {
  /* v8 ignore next -- origin pointers are JSON Pointers */
  const written = parsePointer(pointer) ?? [];
  const inside = written.length <= content.length && written.every((segment, index) => content[index] === segment);
  return inside ? written.length : -1;
}

/** Findings with the producing change attached where it is computable. */
export function withChanges(findings: readonly Finding[], expected: ExpectedOk): Finding[] {
  return findings.map((item) => {
    const file = item.location.file;
    if (file === undefined || item.location.change !== undefined) return item;
    const version = expected.derived.state.get(file)?.model?.version;
    const change = changeAt(expected.applied.origins, {
      file,
      pointer: item.location.pointer ?? '',
      ...(version === undefined ? {} : { version }),
    });
    return change === undefined ? item : { ...item, location: { ...item.location, change } };
  });
}

/** A key of a finding that survives version moves (the version segment of model file pointers dropped). */
export function stableKey(item: Finding, versions: ReadonlySet<string>): string {
  /* v8 ignore next -- finding pointers are JSON Pointers */
  const segments = parsePointer(item.location.pointer ?? '') ?? [];
  const pointer =
    segments[0] !== undefined && versions.has(segments[0]) ? segments.slice(1).join('/') : segments.join('/');
  const parts = [item.rule, item.message.template, item.message.text, item.location.file ?? '', pointer];
  return [...parts, item.context?.endpoint ?? ''].join('\u0000');
}

async function checkOf(
  tree: Tree,
  store: FileStore,
  check: GateCheck,
): Promise<{ readonly findings: readonly Finding[]; readonly failed: readonly string[] }> {
  const stages = check.stages.filter((stage) => !OWN_STAGES.has(stage.id));
  const result = await runCheck({
    tree,
    manifest: check.manifest,
    store,
    referenceDate: check.referenceDate,
    stages,
    rules: check.rules,
  });
  const failed = result.stages.filter((stage) => stage.state === 'failed').map((stage) => stage.id);
  return { findings: result.findings, failed };
}

/** RT-006 when a check stage of the result failed internally: what it would have found is unknown, so apply stops. */
function incomplete(failed: readonly string[]): Finding[] {
  if (failed.length === 0) return [];
  return [
    createFinding(MIGRATE_REGISTRY.require('RT-006'), {
      template: 'refused',
      vars: { mode: 'migration' },
      actual: [...failed],
    }),
  ];
}

function versionKeys(trees: readonly Tree[]): Set<string> {
  const keys = new Set<string>();
  for (const tree of trees)
    for (const file of tree.files.values()) if (file.model !== undefined) keys.add(file.model.version);
  return keys;
}

/**
 * Normalization findings apply never fixes: a non-canonical file name (TR-003) comes only from the path a migration
 * gave a file, and check would then fail on the tree apply wrote (its fix is a rename in the migration).
 */
const BLOCKING_NORMALIZATION: ReadonlySet<string> = new Set(['TR-003']);

/** Whether a finding the base did not have stops apply. */
function blocks(item: Finding): boolean {
  return item.level === 'E' || BLOCKING_NORMALIZATION.has(item.rule);
}

/** Runs the gate on an expected tree. */
export async function migrationGate(input: GateInput): Promise<GateResult> {
  const { expected, layout } = input;
  const base = expected.base.tree;
  const result = await treeOfFiles(expected.files, layout, expected.base.parses);
  const assembled = { before: assemble(base), after: assemble(result) };
  const endpoints = classifyEndpoints(buildModel(assembled.before.document), buildModel(assembled.after.document));
  const breaking = breakingFindings({ base, result }, assembled, endpoints);
  if (input.check === undefined) return { blocking: withChanges(breaking, expected), findings: [], endpoints };
  const checked = await checkOf(result, storeOfFiles(expected.files), input.check);
  const after = withChanges(checked.findings, expected);
  const before = (await checkOf(base, storeOfFiles(expected.base.files), input.check)).findings;
  const keys = versionKeys([base, result]);
  const known = new Set(before.map((item) => stableKey(item, keys)));
  const fresh = after.filter((item) => blocks(item) && !known.has(stableKey(item, keys)));
  const blocking = [...withChanges(breaking, expected), ...fresh, ...incomplete(checked.failed)];
  return { blocking, findings: after, endpoints };
}
