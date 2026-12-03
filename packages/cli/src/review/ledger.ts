/**
 * The completeness ledger (AD §13.1 "completeness guarantee"): every changed file, every changed node and every
 * classified API change is assigned to exactly one section item. An entry names the item keys that could explain it,
 * most specific first; the first key a section actually listed wins. An entry no listed item explains is unclassified
 * (section 9), which the diff tests require to be empty on their fixtures.
 */
import type { ClassifiedChange, EndpointChanges } from '../compare/index.ts';
import { optional } from '../util/index.ts';
import type { NodeEntry } from './entries.ts';
import type { ChangedFile } from './files.ts';
import type { Groups } from './groups.ts';
import type { SectionId, UnclassifiedEntry } from './types.ts';

export interface LedgerInput {
  readonly files: readonly ChangedFile[];
  readonly nodes: readonly NodeEntry[];
  readonly api: readonly EndpointChanges[];
  readonly document: readonly ClassifiedChange[];
  readonly groups: Groups;
  /** Every item key the sections listed */
  readonly registry: ReadonlySet<string>;
}

export interface LedgerResult {
  readonly files: number;
  readonly nodes: number;
  readonly api: number;
  readonly sections: Readonly<Partial<Record<SectionId, number>>>;
  readonly unclassified: readonly UnclassifiedEntry[];
}

const SECTIONS: ReadonlyMap<string, SectionId> = new Map<string, SectionId>([
  ['verdict', 'verdict'],
  ['migration', 'migrations'],
  ['migrations', 'migrations'],
  ['policy', 'policy'],
  ['model', 'models'],
  ['group', 'groups'],
  ['endpoint', 'endpoints'],
  ['endpoint-file', 'endpoints'],
  ['document', 'endpoints'],
  ['rename', 'renames'],
]);

/** The section of an item key (`model:schemas/Order.yaml` → `models`). */
export function sectionOf(key: string): SectionId {
  return SECTIONS.get(key.split(':', 1).join('')) ?? 'unclassified';
}

const documentKeys = (): string[] => ['document'];
const modelFileKeys = (path: string): string[] => [`rename:${path}`, `model:${path}`];

const FILE_KEYS: Readonly<Record<string, (path: string) => string[]>> = {
  manifest: () => ['policy:manifest'],
  inventory: () => ['migrations:inventory'],
  migration: (path) => [`migration:${path}`],
  'schema-model': modelFileKeys,
  'example-model': modelFileKeys,
  endpoint: (path) => [`rename:${path}`, `endpoint-file:${path}`],
  'endpoint-examples': (path) => [`endpoint-file:${path}`],
  openapi: documentKeys,
  'security-scheme': documentKeys,
};

function keysOf<T>(table: Readonly<Record<string, T>>, kind: string): T | undefined {
  return Object.hasOwn(table, kind) ? table[kind] : undefined;
}

/** Item keys that explain a changed file. */
export function fileKeys(file: ChangedFile): string[] {
  if (file.formattingOnly) return ['verdict:formatting'];
  return keysOf(FILE_KEYS, file.kind)?.(file.path) ?? [];
}

type NodeKeys = (node: NodeEntry, groups: Groups) => (string | undefined)[];

const endpointFileKeys: NodeKeys = (node) => [`endpoint-file:${node.file}`];
const modelKeys: NodeKeys = (node) => [`model:${node.file}`];

/** Endpoint file nodes by role; other roles (`versions`) belong to the endpoint item. */
const ENDPOINT_ROLES: Readonly<Partial<Record<NodeEntry['role'], NodeKeys>>> = {
  route: (node) => [`rename:${node.file}`],
  marker: (node) => [`policy:marker:${node.file}#${node.pointer}`],
  'ref-move': (node) => [`model:${String(node.target)}`, `endpoint-file:${node.file}`],
  content: (node, groups) => [groups.claim(node.file, node.pointer), `endpoint-file:${node.file}`],
};

const NODE_KEYS: Readonly<Record<string, NodeKeys>> = {
  manifest: (node) => [`policy:manifest:${node.pointer}`],
  inventory: () => ['migrations:inventory'],
  migration: (node) => [`migration:${node.file}`],
  'schema-model': modelKeys,
  'example-model': modelKeys,
  endpoint: (node, groups) => (ENDPOINT_ROLES[node.role] ?? endpointFileKeys)(node, groups),
  'endpoint-examples': endpointFileKeys,
  openapi: documentKeys,
  'security-scheme': documentKeys,
};

/** Item keys that explain a changed node. */
export function nodeKeys(node: NodeEntry, groups: Groups): string[] {
  const keys = keysOf(NODE_KEYS, node.kind)?.(node, groups) ?? [];
  return keys.filter((key) => key !== undefined);
}

interface Entry {
  readonly keys: readonly string[];
  readonly unclassified: UnclassifiedEntry;
}

function fileEntry(file: ChangedFile): Entry {
  return { keys: fileKeys(file), unclassified: { id: `file:${file.path}`, kind: 'file', file: file.path } };
}

function nodeEntry(node: NodeEntry, groups: Groups): Entry {
  const unclassified: UnclassifiedEntry = {
    id: `node:${node.file}#${node.pointer}`,
    kind: 'node',
    file: node.file,
    pointer: node.pointer,
    ...optional('before', node.before),
    ...optional('after', node.after),
  };
  return { keys: nodeKeys(node, groups), unclassified };
}

function apiEntries(input: LedgerInput): Entry[] {
  const endpoint = input.api.flatMap((changes) =>
    changes.changes.map((change) => ({
      keys: [`endpoint:${changes.route}`],
      unclassified: { id: `api:${changes.route}#${change.pointer}`, kind: 'api' as const, pointer: change.pointer },
    })),
  );
  const document = input.document.map((change) => ({
    keys: ['document'],
    unclassified: { id: `api:document#${change.pointer}`, kind: 'api' as const, pointer: change.pointer },
  }));
  return [...endpoint, ...document];
}

/** Assigns every entry; counts per section and the unclassified entries. */
export function assignLedger(input: LedgerInput): LedgerResult {
  const entries = [
    ...input.files.map(fileEntry),
    ...input.nodes.map((node) => nodeEntry(node, input.groups)),
    ...apiEntries(input),
  ];
  const sections: Partial<Record<SectionId, number>> = {};
  const unclassified: UnclassifiedEntry[] = [];
  for (const entry of entries) {
    const key = entry.keys.find((candidate) => input.registry.has(candidate));
    if (key === undefined) unclassified.push(entry.unclassified);
    else sections[sectionOf(key)] = (sections[sectionOf(key)] ?? 0) + 1;
  }
  const api = input.api.reduce((total, changes) => total + changes.changes.length, 0) + input.document.length;
  return { files: input.files.length, nodes: input.nodes.length, api, sections, unclassified };
}
