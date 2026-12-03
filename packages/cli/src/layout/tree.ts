/**
 * Loading a tree (AD §4.1, §11.2 step 1): every file of `openapi.yaml` and the tree folders is read from any
 * `FileStore`, parsed strictly with ranges, classified by content (with the folder rules, RV-014), its header detected,
 * model files unwrapped (RV-002 for a broken version form) and endpoint markers and versions read (TR-005, RV-007).
 * Files outside the tree are ignored. A `Tree` is immutable.
 */
import { createFinding, createRuleRegistry, type Finding, type SourceRange } from '../report/index.ts';
import {
  RV_RULES,
  VERSIONS_KEY,
  parseEndpointVersions,
  unwrapModel,
  type EndpointVersions,
  type ModelFile,
  type StructureProblem,
} from '../revision/index.ts';
import { READ_CONCURRENCY, mapLimit, type FileStore } from '../store/index.ts';
import { childPointer, getAtPointer, optional, sha256, type Json, type Sha256 } from '../util/index.ts';
import { parseYamlBytes, type ParsedYaml } from '../yaml/index.ts';
import { DEFAULT_LAYOUT, treeFolderOf, type Layout, type TreeFolder } from './folders.ts';
import { classifyFile, type FileKind } from './kinds.ts';
import { nameOfFile } from './names.ts';
import { ENDPOINT_KEY, endpointRoute, type Route } from './placement.ts';
import { LAYOUT_RULES } from './rules.ts';

export interface TreeFile {
  /** Repository path */
  readonly path: string;
  readonly folder: TreeFolder;
  readonly kind: FileKind;
  readonly bytes: Uint8Array;
  readonly sha256: Sha256;
  /** Whether the first line is the generated-file header */
  readonly hasHeader: boolean;
  /** Whether the file parsed without findings (otherwise `value` is `null`) */
  readonly parsed: boolean;
  /** The whole parsed value */
  readonly value: Json;
  /** Range of every node by file pointer */
  readonly ranges: ReadonlyMap<string, SourceRange>;
  /** The content layers above work on: the current version of a model file, the value of every other file */
  readonly content: Json;
  /** File pointer of the content root: `/v1.0` for a model file, `''` otherwise */
  readonly contentPointer: string;
  readonly model?: ModelFile;
  readonly route?: Route;
  readonly versions?: EndpointVersions;
  /** Decoded file base name: the operationId of an endpoint, the component name of a schema, scheme or example file */
  readonly name?: string;
}

export interface Tree {
  readonly layout: Layout;
  /** Files by repository path, in code-point order */
  readonly files: ReadonlyMap<string, TreeFile>;
  readonly findings: readonly Finding[];
}

/**
 * Parse results by path and content hash, shared by the loads of one operation that reads many similar trees (a
 * replay of every migration, a changelog over every merged commit): an unchanged file is parsed once.
 */
export type ParseCache = Map<string, ParsedYaml>;

export interface LoadOptions {
  readonly layout?: Layout;
  /** Reuse and record parse results (default: every file is parsed) */
  readonly cache?: ParseCache;
}

/** Digests by bytes object: stores hand out the same bytes for the same content (a blob cache), never mutated. */
const DIGESTS = new WeakMap<Uint8Array, string>();

function digestOf(bytes: Uint8Array): string {
  const known = DIGESTS.get(bytes);
  if (known !== undefined) return known;
  const digest = sha256(bytes);
  DIGESTS.set(bytes, digest);
  return digest;
}

function parseCached(input: { path: string; bytes: Uint8Array }, cache: ParseCache | undefined): ParsedYaml {
  const key = cache === undefined ? '' : `${input.path}\n${digestOf(input.bytes)}`;
  const known = cache?.get(key);
  if (known !== undefined) return known;
  const parsed = parseYamlBytes(input.bytes, { file: input.path });
  cache?.set(key, parsed);
  return parsed;
}

const REGISTRY = createRuleRegistry([...RV_RULES, ...LAYOUT_RULES]);

interface Draft {
  readonly path: string;
  readonly ranges: ReadonlyMap<string, SourceRange>;
  readonly findings: Finding[];
}

function report(draft: Draft, rule: string, at: { readonly template: string; readonly pointer: string }): void {
  draft.findings.push(
    createFinding(REGISTRY.require(rule), {
      template: at.template,
      file: draft.path,
      pointer: at.pointer,
      ...optional('range', draft.ranges.get(at.pointer)),
    }),
  );
}

const HISTORY_TEMPLATE = (problem: StructureProblem): string =>
  problem.code === 'history-sequence' || problem.code === 'first-version' ? 'history-sequence' : 'history-entry';

function modelParts(draft: Draft, value: Json): Pick<TreeFile, 'content' | 'contentPointer' | 'model'> {
  const unwrapped = unwrapModel(value);
  if (!unwrapped.ok) {
    report(draft, 'RV-002', { template: 'not-versioned', pointer: '' });
    return { content: value, contentPointer: '' };
  }
  for (const problem of unwrapped.problems)
    report(draft, 'RV-002', { template: HISTORY_TEMPLATE(problem), pointer: problem.pointer });
  const { model } = unwrapped;
  return { content: model.content, contentPointer: childPointer('', model.version), model };
}

function endpointParts(draft: Draft, value: Json): Pick<TreeFile, 'route' | 'versions'> {
  const route = endpointRoute(value);
  if (typeof route !== 'object') report(draft, 'TR-005', { template: 'route-form', pointer: `/${ENDPOINT_KEY}` });
  const { versions, problems } = parseEndpointVersions(getAtPointer(value, `/${VERSIONS_KEY}`));
  for (const problem of problems)
    report(draft, 'RV-007', {
      template: problem.code === 'missing-field' ? 'missing' : 'malformed',
      pointer: problem.pointer,
    });
  return { ...(typeof route === 'object' ? { route } : {}), versions };
}

const KIND_PARTS: Partial<Record<FileKind, (draft: Draft, value: Json) => Partial<TreeFile>>> = {
  'schema-model': modelParts,
  'example-model': modelParts,
  endpoint: endpointParts,
};

function namedKind(kind: FileKind): boolean {
  return kind !== 'openapi' && kind !== 'unknown' && kind !== 'endpoint-examples';
}

function buildFile(
  input: { readonly path: string; readonly folder: TreeFolder; readonly bytes: Uint8Array },
  parsed: ParsedYaml,
  findings: Finding[],
): TreeFile {
  const { path, folder, bytes } = input;
  const draft: Draft = { path, ranges: parsed.ranges, findings };
  findings.push(...parsed.findings);
  const value = parsed.ok ? parsed.value : null;
  const classified = parsed.ok ? classifyFile({ path, folder, value }) : { kind: 'unknown' as const };
  if (classified.problem !== undefined) report(draft, 'RV-014', { template: classified.problem, pointer: '' });
  const extra = parsed.ok ? (KIND_PARTS[classified.kind]?.(draft, value) ?? {}) : {};
  const name = namedKind(classified.kind) ? nameOfFile(path) : undefined;
  return {
    path,
    folder,
    kind: classified.kind,
    bytes,
    sha256: sha256(bytes),
    hasHeader: parsed.hasHeader,
    parsed: parsed.ok,
    value,
    ranges: parsed.ranges,
    content: value,
    contentPointer: '',
    ...extra,
    ...optional('name', name),
  };
}

/** Loads the tree of a store: every file of `openapi.yaml` and the tree folders, parsed and classified. */
export async function loadTree(store: FileStore, options: LoadOptions = {}): Promise<Tree> {
  const layout = options.layout ?? DEFAULT_LAYOUT;
  const paths = (await store.list()).flatMap((path) => {
    const folder = treeFolderOf(path, layout);
    return folder === undefined ? [] : [{ path, folder }];
  });
  const read = await mapLimit(paths, READ_CONCURRENCY, async (entry) => ({
    ...entry,
    bytes: await store.read(entry.path),
  }));
  const findings: Finding[] = [];
  const files = new Map<string, TreeFile>();
  for (const { path, folder, bytes } of read) {
    if (bytes === undefined) continue;
    const parsed = parseCached({ path, bytes }, options.cache);
    files.set(path, buildFile({ path, folder, bytes }, parsed, findings));
  }
  return { layout, files, findings };
}

/** The files of a tree of one kind, in path order. */
export function filesOfKind(tree: Tree, kind: FileKind): readonly TreeFile[] {
  return [...tree.files.values()].filter((file) => file.kind === kind);
}
