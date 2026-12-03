/**
 * Steps 1 and 2 of the pipeline (AD §8.3): read the entry through the controlled store, detect its version, bundle a
 * multi-file input in memory and cross-check the bundle against a direct dereference of the raw files; remove the
 * output markers of an aspec bundle (`x-aspec-source`, `x-aspec-unchecked`).
 */
import type { Finding } from '../../report/index.ts';
import {
  childPointer,
  isJsonArray,
  isJsonObject,
  objectFromEntries,
  type Json,
  type JsonObject,
} from '../../util/index.ts';
import { InitStop, initFinding, stopOnErrors } from '../findings.ts';
import { bundleInput, type BundledInput, type SourceLocation } from './bundle.ts';
import { DocumentRefusal, readDocument, type DocumentSource, type LoadedDocument } from './documents.ts';
import { lossDifference, type Position } from './verify.ts';
import { detectVersion, type SourceDialect } from './version.ts';

export interface InputRequest {
  readonly source: DocumentSource;
  /** Entry path relative to the store root */
  readonly entry: string;
  readonly convert: boolean;
  readonly strict: boolean;
}

export interface LoadedInput {
  /** The entry path (relative to the input boundary) */
  readonly entry: string;
  /** The snapshot: the bundled input in its source dialect */
  readonly doc: JsonObject;
  readonly dialect: SourceDialect;
  /** The `openapi` field as written */
  readonly version: string;
  /** Every document read, entry first */
  readonly files: readonly string[];
  /** Output markers of an aspec bundle that were removed (pointers) */
  readonly removedMarkers: readonly string[];
  /** Source file and pointer of a snapshot pointer */
  readonly locate: (pointer: string) => SourceLocation;
  /** Warnings */
  readonly findings: readonly Finding[];
}

export const BUNDLE_MARKERS: readonly string[] = ['x-aspec-source', 'x-aspec-unchecked'];

async function readEntry(source: DocumentSource, entry: string): Promise<LoadedDocument> {
  try {
    return await readDocument(source, entry);
  } catch (error) {
    if (!(error instanceof DocumentRefusal)) throw error;
    if (error.reason === 'parse') throw new InitStop(error.findings);
    throw new InitStop([initFinding('RF-002', { template: 'input-missing', file: entry })]);
  }
}

function stripMarkers(value: Json, pointer: string, removed: string[]): Json {
  if (isJsonArray(value)) return value.map((item, index) => stripMarkers(item, childPointer(pointer, index), removed));
  return isJsonObject(value) ? stripObject(value, pointer, removed) : value;
}

function stripObject(value: JsonObject, pointer: string, removed: string[]): JsonObject {
  return objectFromEntries(
    Object.entries(value).flatMap(([key, item]): (readonly [string, Json])[] => {
      if (!BUNDLE_MARKERS.includes(key)) return [[key, stripMarkers(item, childPointer(pointer, key), removed)]];
      removed.push(childPointer(pointer, key));
      return [];
    }),
  );
}

function locator(entry: string, provenance: ReadonlyMap<string, SourceLocation>) {
  const prefixes = [...provenance].sort(([a], [b]) => b.length - a.length);
  return (pointer: string): SourceLocation => {
    const found = prefixes.find(([key]) => pointer === key || pointer.startsWith(`${key}/`));
    if (found === undefined) return { file: entry, pointer };
    const [prefix, source] = found;
    return { file: source.file, pointer: `${source.pointer}${pointer.slice(prefix.length)}` };
  };
}

function hoisted(entryValue: JsonObject, provenance: ReadonlyMap<string, SourceLocation>) {
  const components = entryValue['components'];
  return (parent: Position, key: string): boolean => {
    const at = childPointer(parent.pointer, key);
    if (at === '/components') return !isJsonObject(components);
    if (parent.pointer === '/components') return !isJsonObject(components) || components[key] === undefined;
    return provenance.has(at);
  };
}

/** Stops `init` with RF-006 when the bundle differs from a direct dereference of the raw files. */
export function checkLoss(entry: string, entryValue: JsonObject, bundled: BundledInput): void {
  if (bundled.documents.size <= 1) return;
  const difference = lossDifference({
    raw: { documents: bundled.documents },
    entry,
    bundled: bundled.doc,
    extra: hoisted(entryValue, bundled.provenance),
  });
  if (difference === undefined) return;
  throw new InitStop([
    initFinding('RF-006', {
      template: 'bundle-loss',
      file: difference.raw.doc,
      pointer: difference.raw.pointer,
      actual: { bundledPointer: difference.bundled.pointer },
    }),
  ]);
}

/** Loads, detects, bundles and verifies the input; a blocking problem stops the pipeline. */
export async function loadInput(request: InputRequest): Promise<LoadedInput> {
  const entry = await readEntry(request.source, request.entry);
  if (!isJsonObject(entry.value))
    throw new InitStop([initFinding('IN-005', { template: 'not-a-document', file: request.entry })]);
  const detected = detectVersion(entry.value, {
    file: request.entry,
    convert: request.convert,
    strict: request.strict,
  });
  stopOnErrors(detected.findings);
  const bundled = await bundleInput(request.source, { id: request.entry, value: entry.value });
  stopOnErrors(bundled.errors);
  checkLoss(request.entry, entry.value, bundled);
  const removed: string[] = [];
  return {
    entry: request.entry,
    doc: stripObject(bundled.doc, '', removed),
    dialect: detected.dialect,
    version: detected.version,
    files: [...bundled.documents.keys()],
    removedMarkers: removed,
    locate: locator(request.entry, bundled.provenance),
    findings: [...entry.findings, ...detected.findings, ...bundled.findings],
  };
}
