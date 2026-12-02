/**
 * Strict YAML parse with ranges (AD §11.2 step 1). A file must be one YAML 1.2 document within the JSON data model:
 * syntax errors and extra documents are IN-001, repeated keys IN-002 (the first definition is kept), aliases, anchors,
 * tags outside the core schema, non-string or complex keys, non-finite numbers, inexact integers and excessive nesting
 * IN-003, conflict markers IN-004 (checked first, on the text). The value is built with every node's range by pointer.
 */
import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  LineCounter,
  parseAllDocuments,
  type Node,
  type Pair,
  type Scalar,
} from 'yaml';
import { CORE_REGISTRY, createFinding, type Finding, type RelatedLocation, type SourceRange } from '../report/index.ts';
import {
  childPointer,
  isJsonPrimitive,
  optional,
  setOwn,
  type Json,
  type MutableJsonObject,
  type TemplateVars,
} from '../util/index.ts';
import { hasHeader } from './header.ts';

/** Deepest collection nesting a file may have. */
export const MAX_YAML_DEPTH = 256;

export interface ParseOptions {
  /** Repository path used in finding locations */
  readonly file?: string;
}

export interface ParsedYaml {
  /** True when there are no findings */
  readonly ok: boolean;
  /** The value; `null` when the text could not be parsed (best effort when only IN-002/IN-003 findings exist) */
  readonly value: Json;
  readonly findings: readonly Finding[];
  /** Range of every node by JSON Pointer (`''` is the root); a key with an empty value maps to the key's range */
  readonly ranges: ReadonlyMap<string, SourceRange>;
  /** Whether the first line is the generated-file header */
  readonly hasHeader: boolean;
}

const MARKER = /^(?:<{7}|={7}|>{7}|\|{7})(?: |$)/;
const CORE_TAGS = new Set(['str', 'int', 'float', 'bool', 'null', 'map', 'seq'].map((t) => `tag:yaml.org,2002:${t}`));

interface Context {
  readonly file: string | undefined;
  readonly lines: LineCounter;
  readonly findings: Finding[];
  readonly ranges: Map<string, SourceRange>;
}

function report(
  ctx: Context,
  rule: string,
  input: { template: string; range?: SourceRange; vars?: TemplateVars },
): void {
  ctx.findings.push(
    createFinding(CORE_REGISTRY.require(rule), {
      template: input.template,
      ...optional('vars', input.vars),
      ...optional('file', ctx.file),
      ...optional('range', input.range),
    }),
  );
}

function related(ctx: Context, ranges: readonly (SourceRange | undefined)[], role: string): RelatedLocation[] {
  return ranges.map((range) => ({ ...optional('file', ctx.file), ...optional('range', range), role }));
}

function rangeOf(ctx: Context, offsets: readonly [number, number, ...number[]]): SourceRange {
  const start = ctx.lines.linePos(offsets[0]);
  const end = ctx.lines.linePos(offsets[1]);
  return { startLine: start.line, startColumn: start.col, endLine: end.line, endColumn: end.col };
}

/** Range of a parsed node; `undefined` for an absent value. */
function rangeOfAny(ctx: Context, value: unknown): SourceRange | undefined {
  return isNode(value) && value.range ? rangeOf(ctx, value.range) : undefined;
}

/** Records the first defined range for a pointer (an absent value takes its key's range). */
function record(ctx: Context, pointer: string, ...candidates: readonly (SourceRange | undefined)[]): void {
  for (const range of candidates) {
    if (range) {
      ctx.ranges.set(pointer, range);
      return;
    }
  }
}

/** Line ranges of conflict-marker lines. */
export function conflictMarkerLines(text: string): number[] {
  return text.split('\n').flatMap((line, index) => (MARKER.test(line) ? [index + 1] : []));
}

function markerFindings(ctx: Context, lines: readonly number[]): void {
  const ranges = lines.map((line) => ({ startLine: line, startColumn: 1, endLine: line, endColumn: 8 }));
  ctx.findings.push(
    createFinding(CORE_REGISTRY.require('IN-004'), {
      template: 'conflict-markers',
      vars: { count: lines.length },
      ...optional('file', ctx.file),
      ...optional('range', ranges[0]),
      related: related(ctx, ranges.slice(1), 'conflict-marker'),
    }),
  );
}

function scalarValue(ctx: Context, node: Scalar): Json {
  const value = node.value;
  if (typeof value === 'number' && !Number.isFinite(value)) {
    report(ctx, 'IN-003', { template: 'non-finite-number', ...optional('range', rangeOfAny(ctx, node)) });
    return null;
  }
  if (typeof value === 'number' && !Number.isSafeInteger(value) && isInexactInteger(node, value)) {
    report(ctx, 'IN-003', { template: 'unsafe-integer', ...optional('range', rangeOfAny(ctx, node)) });
  }
  return isJsonPrimitive(value) ? value : null;
}

/**
 * An integer literal that lost precision: its number is neither exactly the written integer nor written back as it
 * (`9007199254740993` becomes `9007199254740992`; `33251957256157350` is kept, it is the shortest form of its number).
 */
function isInexactInteger(node: Scalar, value: number): boolean {
  const source = String(node.source);
  if (!/^[-+]?\d+$/.test(source) || !Number.isInteger(value)) return false;
  const written = source.replace(/^\+/, '').replace(/^(-?)0+(?=\d)/, '$1');
  return written !== String(value) && BigInt(source) !== BigInt(value);
}

function checkNodeFeatures(ctx: Context, node: Node): void {
  const range = optional('range', rangeOfAny(ctx, node));
  if (node.anchor !== undefined) report(ctx, 'IN-003', { template: 'anchor', ...range });
  if (node.tag !== undefined && !CORE_TAGS.has(node.tag)) report(ctx, 'IN-003', { template: 'tag', ...range });
}

function keyOf(ctx: Context, pair: Pair): string | undefined {
  const key = pair.key;
  if (isScalar(key)) {
    checkNodeFeatures(ctx, key);
    if (typeof key.value === 'string') return key.value;
    report(ctx, 'IN-003', { template: 'non-string-key', ...optional('range', rangeOfAny(ctx, key)) });
    return String(key.source);
  }
  const template = isAlias(key) ? 'alias' : 'complex-key';
  report(ctx, 'IN-003', { template, ...optional('range', rangeOfAny(ctx, key)) });
  return undefined;
}

function duplicateKey(
  ctx: Context,
  range: SourceRange | undefined,
  previous: readonly (SourceRange | undefined)[],
): void {
  ctx.findings.push(
    createFinding(CORE_REGISTRY.require('IN-002'), {
      template: 'duplicate-key',
      ...optional('file', ctx.file),
      ...optional('range', range),
      related: related(ctx, previous, 'previous-definition'),
    }),
  );
}

interface Walk {
  readonly pointer: string;
  readonly depth: number;
}

function mapValue(ctx: Context, pairs: readonly Pair[], walk: Walk): Json {
  const out: MutableJsonObject = {};
  const seen = new Map<string, (SourceRange | undefined)[]>();
  for (const pair of pairs) {
    const key = keyOf(ctx, pair);
    if (key === undefined) continue;
    const keyRange = rangeOfAny(ctx, pair.key);
    const previous = seen.get(key);
    seen.set(key, [...(previous ?? []), keyRange]);
    if (previous !== undefined) {
      duplicateKey(ctx, keyRange, previous);
      continue;
    }
    const pointer = childPointer(walk.pointer, key);
    record(ctx, pointer, rangeOfAny(ctx, pair.value), keyRange);
    setOwn(out, key, toJson(ctx, pair.value, { pointer, depth: walk.depth + 1 }));
  }
  return out;
}

function toJson(ctx: Context, node: unknown, walk: Walk): Json {
  if (!isNode(node)) return null;
  const range = rangeOfAny(ctx, node);
  if (isAlias(node)) {
    report(ctx, 'IN-003', { template: 'alias', ...optional('range', range) });
    return null;
  }
  checkNodeFeatures(ctx, node);
  if (walk.depth > MAX_YAML_DEPTH) {
    report(ctx, 'IN-003', { template: 'too-deep', vars: { limit: MAX_YAML_DEPTH }, ...optional('range', range) });
    return null;
  }
  if (isMap(node)) return mapValue(ctx, node.items, walk);
  if (isSeq(node)) {
    return node.items.map((item, index) => {
      const pointer = childPointer(walk.pointer, index);
      record(ctx, pointer, rangeOfAny(ctx, item));
      return toJson(ctx, item, { pointer, depth: walk.depth + 1 });
    });
  }
  return scalarValue(ctx, node);
}

function result(ctx: Context, value: Json, text: string): ParsedYaml {
  const ok = ctx.findings.length === 0;
  return { ok, value, findings: ctx.findings, ranges: ctx.ranges, hasHeader: hasHeader(text) };
}

/** Parses one strict YAML document; never throws for bad input (findings say what is wrong). */
export function parseYaml(text: string, options: ParseOptions = {}): ParsedYaml {
  const ctx: Context = { file: options.file, lines: new LineCounter(), findings: [], ranges: new Map() };
  const markers = conflictMarkerLines(text);
  if (markers.length > 0) {
    markerFindings(ctx, markers);
    return result(ctx, null, text);
  }
  const documents = parseAllDocuments(text, {
    version: '1.2',
    uniqueKeys: false,
    strict: true,
    prettyErrors: false,
    lineCounter: ctx.lines,
  });
  return result(ctx, documentValue(ctx, documents), text);
}

/** The value of the only document, or `null` with IN-001 findings. */
function documentValue(ctx: Context, documents: ReturnType<typeof parseAllDocuments>): Json {
  const [document, second] = documents;
  if (second !== undefined) {
    report(ctx, 'IN-001', { template: 'multiple-documents', ...optional('range', rangeOfAny(ctx, second.contents)) });
    return null;
  }
  for (const error of document?.errors ?? [])
    report(ctx, 'IN-001', { template: 'syntax', range: rangeOf(ctx, error.pos) });
  if (document === undefined || document.errors.length > 0) return null;
  record(ctx, '', rangeOfAny(ctx, document.contents));
  return toJson(ctx, document.contents, { pointer: '', depth: 0 });
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Decodes UTF-8 (a BOM is dropped) and parses; invalid UTF-8 is IN-001 `encoding`. */
export function parseYamlBytes(bytes: Uint8Array, options: ParseOptions = {}): ParsedYaml {
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    const ctx: Context = { file: options.file, lines: new LineCounter(), findings: [], ranges: new Map() };
    report(ctx, 'IN-001', { template: 'encoding' });
    return { ok: false, value: null, findings: ctx.findings, ranges: ctx.ranges, hasHeader: false };
  }
  return parseYaml(text, options);
}
