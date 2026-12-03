/**
 * Multi-file input bundled in memory with api-ref-bundler 1.0.0 (AD §8.3 step 2, §16.5): the reference graph is built
 * once with `createBundler`; documents are read only through `readDocument` (boundary, remote policy, strict parse);
 * provenance comes from the bundler's source map; unresolved references come from the graph's typed errors, reported
 * at the referring `$ref` (RF-001, RF-002, RF-006, or the parse findings of the failing document).
 */
import { createBundler, type Site } from 'api-ref-bundler';
import type { Finding } from '../../report/index.ts';
import { clone, formatPointer, isJson, isJsonObject, type Json, type JsonObject } from '../../util/index.ts';
import { refId } from '../../compare/index.ts';
import { initFinding } from '../findings.ts';
import { DocumentRefusal, readDocument, type DocumentSource } from './documents.ts';

export interface SourceLocation {
  readonly file: string;
  readonly pointer: string;
}

export interface BundledInput {
  /** The bundled document (references between hoisted components are internal) */
  readonly doc: JsonObject;
  /** Every document read, by id (the entry first) */
  readonly documents: ReadonlyMap<string, Json>;
  /** Output pointer → source location of every hoisted definition */
  readonly provenance: ReadonlyMap<string, SourceLocation>;
  /** Warnings of the parse of every document */
  readonly findings: readonly Finding[];
  /** Blocking findings: references that do not resolve */
  readonly errors: readonly Finding[];
}

interface Reader {
  readonly documents: Map<string, Json>;
  readonly findings: Finding[];
}

const REFUSALS: Readonly<Record<Exclude<DocumentRefusal['reason'], 'parse'>, readonly [string, string]>> = {
  remote: ['RF-001', 'remote-refused'],
  boundary: ['RF-001', 'boundary'],
  'remote-failed': ['RF-001', 'remote-failed'],
  missing: ['RF-002', 'input-missing'],
};

function causeOf(site: Site): unknown {
  return site.error?.cause;
}

interface SiteLocation {
  readonly file: string;
  readonly pointer: string;
  readonly actual: string;
}

function refusalFindings(cause: DocumentRefusal, location: SiteLocation): readonly Finding[] {
  if (cause.reason === 'parse') return cause.findings;
  const [rule, template] = REFUSALS[cause.reason];
  return [initFinding(rule, { template, ...location })];
}

function siteFindings(site: Site): readonly Finding[] {
  const cause = causeOf(site);
  const location = { file: site.document, pointer: formatPointer(site.tokens), actual: site.ref };
  if (cause instanceof DocumentRefusal) return refusalFindings(cause, location);
  if (site.error?.type === 'cycle-without-content')
    return [initFinding('RF-006', { template: 'cycle-without-content', ...location })];
  return [initFinding('RF-002', { template: 'target-missing', ...location })];
}

function unique(findings: readonly Finding[]): Finding[] {
  return [...new Map(findings.map((finding) => [finding.id, finding])).values()];
}

function provenanceOf(
  sourceMap: ReadonlyMap<string, { document: string; tokens: string[] }>,
): Map<string, SourceLocation> {
  const out = new Map<string, SourceLocation>();
  for (const [ref, location] of sourceMap) {
    const pointer = refId(ref);
    /* v8 ignore next -- the bundler writes its source map keys as valid fragments (`#/components/…`) */
    if (pointer !== undefined) out.set(pointer, { file: location.document, pointer: formatPointer(location.tokens) });
  }
  return out;
}

function resolverOf(source: DocumentSource, entry: { id: string; value: Json }, reader: Reader) {
  return async (id: string): Promise<object> => {
    const loaded = id === entry.id ? { value: entry.value, findings: [] } : await readDocument(source, id);
    reader.documents.set(id, loaded.value);
    reader.findings.push(...loaded.findings);
    if (!isJsonObject(loaded.value)) throw new DocumentRefusal('missing');
    return clone(loaded.value);
  };
}

/** Bundles the input from its entry document (already read and parsed). */
export async function bundleInput(
  source: DocumentSource,
  entry: { id: string; value: JsonObject },
): Promise<BundledInput> {
  const reader: Reader = { documents: new Map(), findings: [] };
  const bundler = await createBundler(entry.id, resolverOf(source, entry, reader));
  const errors = unique(bundler.graph.sites.filter((site) => site.error !== undefined).flatMap(siteFindings));
  const single = reader.documents.size <= 1;
  const output: unknown = single || errors.length > 0 ? entry.value : bundler.bundle();
  /* v8 ignore next -- api-ref-bundler emits JSON values for JSON input */
  const doc = isJson(output) && isJsonObject(output) ? output : entry.value;
  return {
    doc,
    documents: reader.documents,
    provenance: single ? new Map() : provenanceOf(bundler.sourceMap),
    findings: reader.findings,
    errors,
  };
}
