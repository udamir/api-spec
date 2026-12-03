/**
 * Reading input documents through the controlled store (AD §8.3 step 1): local paths must stay inside the input
 * boundary (the store root), remote documents are fetched only with `--allow-remote`. Every document is parsed strictly;
 * syntax, duplicate-key and other data-model errors stop `init`, unquoted numeric keys (status codes) are a warning.
 */
import type { Finding } from '../../report/index.ts';
import { isRepoPath, type FileStore } from '../../store/index.ts';
import { parse } from 'yaml';
import { isJson, type Json } from '../../util/index.ts';
import { parseYaml, parseYamlBytes, type ParsedYaml } from '../../yaml/index.ts';

/** Why a document could not be read; the resolver throws it so the bundler records it as the cause. */
export class DocumentRefusal extends Error {
  readonly reason: 'remote' | 'boundary' | 'missing' | 'remote-failed' | 'parse';
  readonly findings: readonly Finding[];

  constructor(reason: DocumentRefusal['reason'], findings: readonly Finding[] = []) {
    super(`document refused: ${reason}`);
    this.name = 'DocumentRefusal';
    this.reason = reason;
    this.findings = findings;
  }
}

export type FetchText = (url: string) => Promise<string>;

export interface DocumentSource {
  readonly store: FileStore;
  readonly allowRemote: boolean;
  readonly fetchText: FetchText;
}

export interface LoadedDocument {
  readonly value: Json;
  /** Warnings of the parse (numeric keys read as strings) */
  readonly findings: readonly Finding[];
}

const REMOTE = /^https?:\/\//i;

/** Whether a document id is a remote URL. */
export function isRemote(id: string): boolean {
  return REMOTE.test(id);
}

/** Input contracts are not owned files: unquoted numeric keys, anchors and aliases are read (with a warning). */
const LENIENT = new Set(['non-string-key', 'alias', 'anchor']);
/** Aliases one input may expand (a guard against alias bombs). */
export const MAX_ALIASES = 10_000;

function lenient(finding: Finding): boolean {
  return finding.rule === 'IN-003' && LENIENT.has(finding.message.template);
}

function expanded(text: string): Json {
  const value: unknown = parse(text, { maxAliasCount: MAX_ALIASES, uniqueKeys: false });
  /* v8 ignore next -- the strict parse accepted the text, so it is JSON data except for aliases */
  return isJson(value) ? value : null;
}

/** The parsed value, or a `parse` refusal with the blocking findings; lenient findings become warnings. */
export function parsedDocument(parsed: ParsedYaml, text: () => string): LoadedDocument {
  const blocking = parsed.findings.filter((finding) => !lenient(finding));
  if (blocking.length > 0) throw new DocumentRefusal('parse', blocking);
  const aliases = parsed.findings.some((finding) => finding.message.template === 'alias');
  return {
    value: aliases ? expanded(text()) : parsed.value,
    findings: parsed.findings.map((finding): Finding => ({ ...finding, level: 'W' })),
  };
}

async function remoteText(source: DocumentSource, id: string): Promise<string> {
  if (!source.allowRemote) throw new DocumentRefusal('remote');
  try {
    return await source.fetchText(id);
  } catch {
    throw new DocumentRefusal('remote-failed');
  }
}

/** Reads and parses one document by id (a repository path under the boundary, or a URL). */
export async function readDocument(source: DocumentSource, id: string): Promise<LoadedDocument> {
  if (isRemote(id)) {
    const text = await remoteText(source, id);
    return parsedDocument(parseYaml(text, { file: id }), () => text);
  }
  if (!isRepoPath(id)) throw new DocumentRefusal('boundary');
  const bytes = await source.store.read(id);
  if (bytes === undefined) throw new DocumentRefusal('missing');
  return parsedDocument(parseYamlBytes(bytes, { file: id }), () => new TextDecoder().decode(bytes));
}
