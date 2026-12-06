/**
 * Reading input documents through the controlled store (AD §8.3 step 1): local paths must stay inside the input
 * boundary (the store root), remote documents are fetched only with `--allow-remote`. Every document is parsed strictly;
 * syntax, duplicate-key and other data-model errors stop `init`, unquoted numeric keys (status codes) are a warning.
 */
import type { Finding } from '../../report/index.ts';
import { isRepoPath, type FileStore } from '../../store/index.ts';
import { parse } from '@aspec/yaml';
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
/**
 * Nodes an input may have with its aliases expanded (a guard against alias bombs: the reader shares an aliased node,
 * every later walk and the serializer expand it).
 */
export const MAX_EXPANDED_NODES = 2_000_000;

function lenient(finding: Finding): boolean {
  return finding.rule === 'IN-003' && LENIENT.has(finding.message.template);
}

/** A node being counted: its children and the count so far. */
interface Frame {
  readonly node: object;
  readonly items: readonly unknown[];
  next: number;
  size: number;
}

/** A recursive alias: the node is its own descendant. */
const CYCLE = -1;

/**
 * Counts the nodes of a value as if every shared node were copied at each use, each shared node counted once
 * (linear in the shared value), without recursion.
 */
class Expansion {
  readonly #sizes = new Map<object, number>();
  readonly #open = new Set<object>();
  readonly #frames: Frame[] = [];

  /** The size of a scalar or of a counted node, `CYCLE`, or `undefined` after opening a frame for the node. */
  #enter(value: unknown): number | undefined {
    if (typeof value !== 'object' || value === null) return 1;
    const known = this.#sizes.get(value);
    if (known !== undefined) return known;
    if (this.#open.has(value)) return CYCLE;
    this.#open.add(value);
    this.#frames.push({ node: value, items: Array.isArray(value) ? value : Object.values(value), next: 0, size: 1 });
    return undefined;
  }

  /** The expanded size of a value, `undefined` when it is over `limit` or cyclic. */
  size(value: unknown, limit: number): number | undefined {
    let done = this.#enter(value);
    for (let frame = this.#frames.at(-1); frame !== undefined; frame = this.#frames.at(-1)) {
      if (done === CYCLE) return undefined;
      frame.size += done ?? 0;
      if (frame.size > limit) return undefined;
      const item = frame.items[frame.next];
      frame.next += 1;
      done = item === undefined ? this.#close(frame) : this.#enter(item);
    }
    return done;
  }

  #close(frame: Frame): number {
    this.#frames.pop();
    this.#open.delete(frame.node);
    this.#sizes.set(frame.node, frame.size);
    return frame.size;
  }
}

/** The value with its aliases read (shared), or `undefined` when expanding them is over the limit or cyclic. */
function expanded(text: string): Json | undefined {
  // the strict parse accepted the text, so it is JSON data except for aliases (and refused repeated keys)
  const value: unknown = parse(text, { duplicateKeys: 'last' });
  if (new Expansion().size(value, MAX_EXPANDED_NODES) === undefined) return undefined;
  /* v8 ignore next -- see above: the data is JSON data */
  return isJson(value) ? value : null;
}

/** The parsed value, or a `parse` refusal with the blocking findings; lenient findings become warnings. */
export function parsedDocument(parsed: ParsedYaml, text: () => string): LoadedDocument {
  const blocking = parsed.findings.filter((finding) => !lenient(finding));
  if (blocking.length > 0) throw new DocumentRefusal('parse', blocking);
  const aliases = parsed.findings.filter((finding) => finding.message.template === 'alias');
  const value = aliases.length > 0 ? expanded(text()) : parsed.value;
  // an alias bomb or a recursive alias: its aliases are the blocking findings
  if (value === undefined) throw new DocumentRefusal('parse', aliases);
  return { value, findings: parsed.findings.map((finding): Finding => ({ ...finding, level: 'W' })) };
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
