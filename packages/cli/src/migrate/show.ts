/**
 * `aspec migration show <file|endpoint> [--resolved] [--diff] [--at base|migration]` (MCD §10): a file (by path,
 * schema name or path stem) or an endpoint (by route or operationId) as the migration leaves it, from the expected tree,
 * so it is right whether or not apply ran. `--resolved` prints an endpoint with every reference resolved (its operation
 * in the assembled document); `--diff` the changes base → migration with the change that wrote each node; `--at base`
 * the element at the base.
 */
import { assemble } from '../assemble/index.ts';
import { endpointRoute, formatRoute, nameOfFile, routeKey, type Layout } from '../layout/index.ts';
import { createFinding, CORE_REGISTRY, type ChangeRef, type Finding } from '../report/index.ts';
import { CHANGE_LISTS, type ChangeListName } from '../revision/index.ts';
import {
  getAtPointer,
  getProp,
  isJson,
  isJsonArray,
  isJsonObject,
  isString,
  objectFromEntries,
  optional,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import { serializeYaml } from '../yaml/index.ts';
import { diffContent } from './diff.ts';
import { textOf, type ExpectedOk } from './expected.ts';
import { changeAt, treeOfFiles } from './gate.ts';
import { contentContext, type StateFile, type TreeState } from './state.ts';

export interface ShowOptions {
  readonly selector: string;
  readonly resolved?: boolean;
  readonly diff?: boolean;
  readonly at?: 'base' | 'migration';
}

export type ShowOutcome =
  | { readonly ok: true; readonly file: string; readonly document: string; readonly data: JsonObject }
  | { readonly ok: false; readonly findings: readonly Finding[] };

function routeMatches(file: StateFile, selector: string): boolean {
  const route = file.kind === 'endpoint' ? endpointRoute(file.content) : undefined;
  if (typeof route !== 'object') return false;
  const [method, ...rest] = selector.trim().split(/\s+/);
  /* v8 ignore next -- a split gives at least one element */
  const wanted = `${(method ?? '').toUpperCase()} ${rest.join(' ')}`;
  return formatRoute(route) === wanted || routeKey(route) === wanted;
}

/** The path an element selector names in a state: a path, an endpoint route or operationId, a schema name or stem. */
export function findElement(state: TreeState, selector: string): string | undefined {
  if (state.has(selector)) return selector;
  const files = [...state];
  const by = (test: (path: string, file: StateFile) => boolean) => files.find(([path, file]) => test(path, file))?.[0];
  return (
    by((_, file) => routeMatches(file, selector)) ??
    by((path, file) => file.kind === 'endpoint' && nameOfFile(path) === selector) ??
    by((path, file) => file.model !== undefined && nameOfFile(path) === selector) ??
    by((path) => path.endsWith(`/${selector}.yaml`) || path === `${selector}.yaml`)
  );
}

function notFound(selector: string): ShowOutcome {
  return {
    ok: false,
    findings: [createFinding(CORE_REGISTRY.require('RT-002'), { template: 'file-missing', actual: selector })],
  };
}

function referenced(document: Json, value: JsonObject): { target: Json; rest: JsonObject } | undefined {
  const ref = getProp(value, '$ref');
  const target = isString(ref) && ref.startsWith('#') ? getAtPointer(document, ref.slice(1)) : undefined;
  if (target === undefined) return undefined;
  return { target, rest: objectFromEntries(Object.entries(value).filter(([key]) => key !== '$ref')) };
}

/** A node with every internal reference resolved; a reference met again on its own path (a cycle) stays. */
function dereference(node: Json, document: Json, path: readonly string[]): Json {
  if (isJsonArray(node)) return node.map((item) => dereference(item, document, path));
  if (!isJsonObject(node)) return node;
  const found = referenced(document, node);
  const ref = getProp(node, '$ref');
  if (found === undefined || !isString(ref) || path.includes(ref))
    return objectFromEntries(Object.entries(node).map(([key, item]) => [key, dereference(item, document, path)]));
  const target = dereference(found.target, document, [...path, ref]);
  const rest = dereference(found.rest, document, path);
  return Object.keys(found.rest).length === 0 ? target : { allOf: [target, rest] };
}

async function resolvedDocument(expected: ExpectedOk, path: string, layout: Layout): Promise<string | undefined> {
  const tree = await treeOfFiles(expected.files, layout, expected.base.parses);
  const assembled = assemble(tree);
  const operation = [...assembled.operations.values()].find((item) => item.file === path);
  const node = operation === undefined ? undefined : getAtPointer(assembled.document, operation.pointer);
  return node === undefined ? undefined : serializeYaml(dereference(node, assembled.document, []));
}

interface DiffItem {
  readonly list: ChangeListName;
  readonly path: string;
  readonly value?: Json;
  readonly change?: ChangeRef;
}

function diffDocument(expected: ExpectedOk, path: string): JsonObject {
  const origin = expected.applied.origin.get(path);
  const final = expected.derived.state.get(path);
  const base = origin === undefined ? undefined : expected.base.state.get(origin);
  if (final === undefined) return { file: path, delete: true };
  if (base === undefined) return { file: path, new: true };
  const lists = diffContent(base.content, final.content, contentContext(final)).lists;
  const items: DiffItem[] = CHANGE_LISTS.flatMap((list) =>
    (lists[list] ?? []).map((item): DiffItem => {
      const change = changeAt(expected.applied.origins, { file: path, pointer: item.path });
      const value = 'value' in item && isJson(item.value) ? item.value : undefined;
      return { list, path: item.path, ...optional('value', value), ...optional('change', change) };
    }),
  );
  return {
    file: path,
    ...optional('from', origin === path ? undefined : origin),
    changes: items.map((item) => ({
      list: item.list,
      path: item.path,
      ...optional('value', item.value),
      ...(item.change === undefined
        ? {}
        : { change: { group: item.change.group, list: item.change.list, index: item.change.index } }),
    })),
  };
}

/** The path a selector names: in the base state for `--at base`, else after the migration (or, deleted, at the base). */
function pathOf(expected: ExpectedOk, options: ShowOptions): string | undefined {
  if (options.at === 'base') return findElement(expected.base.state, options.selector);
  return findElement(expected.derived.state, options.selector) ?? findElement(expected.base.state, options.selector);
}

async function textDocument(
  expected: ExpectedOk,
  input: { path: string; options: ShowOptions; layout: Layout },
): Promise<ShowOutcome> {
  const { path, options } = input;
  const atBase = options.at === 'base';
  const files = atBase ? expected.base.files : expected.files;
  const resolved =
    options.resolved === true && !atBase ? await resolvedDocument(expected, path, input.layout) : undefined;
  const document = resolved ?? textOf(files.get(path));
  /* v8 ignore next -- a path found in a state has its bytes in the same tree */
  if (document === undefined) return notFound(options.selector);
  const data = { file: path, at: atBase ? 'base' : 'migration', resolved: resolved !== undefined };
  return { ok: true, file: path, document, data };
}

/** Shows an element of the expected (or base) tree. */
export async function showElement(expected: ExpectedOk, options: ShowOptions, layout: Layout): Promise<ShowOutcome> {
  const path = pathOf(expected, options);
  if (path === undefined) return notFound(options.selector);
  if (options.diff !== true) return textDocument(expected, { path, options, layout });
  const document = diffDocument(expected, path);
  return { ok: true, file: path, document: serializeYaml(document), data: document };
}
