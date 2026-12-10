/**
 * The CLI's strict YAML parse and comment reading as they were on yaml 2.9.1 (`src/yaml/parse.ts` and `comments.ts`
 * before they moved to `@api-spec/yaml`), frozen as the oracle of the switch: `parseYaml`'s findings, value and ranges and
 * `yamlComments` must stay identical to these on the CLI's inputs and the corpora (`test/yaml/oracle.test.ts` here, and
 * `@api-spec/yaml`'s differential `packages/yaml/test/document/`). Test code: `yaml` is a devDependency for it and
 * `editOracle.ts` only.
 */
import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  LineCounter,
  parseAllDocuments,
  parseDocument,
  type Node,
  type Pair,
  type Scalar,
} from 'yaml';
import {
  CORE_REGISTRY,
  createFinding,
  type Finding,
  type RelatedLocation,
  type SourceRange,
} from '../../src/report/index.ts';
import {
  childPointer,
  isJsonPrimitive,
  optional,
  setOwn,
  type Json,
  type MutableJsonObject,
  type TemplateVars,
} from '../../src/util/index.ts';
import { hasHeader } from '../../src/yaml/index.ts';

/** Deepest collection nesting a file may have. */
const MAX_YAML_DEPTH = 256;

interface ParseOptions {
  /** Repository path used in finding locations */
  readonly file?: string;
}

interface ParsedYaml {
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
function conflictMarkerLines(text: string): number[] {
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
export function oracleParseYaml(text: string, options: ParseOptions = {}): ParsedYaml {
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
export function oracleParseYamlBytes(bytes: Uint8Array, options: ParseOptions = {}): ParsedYaml {
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    const ctx: Context = { file: options.file, lines: new LineCounter(), findings: [], ranges: new Map() };
    report(ctx, 'IN-001', { template: 'encoding' });
    return { ok: false, value: null, findings: ctx.findings, ranges: ctx.ranges, hasHeader: false };
  }
  return oracleParseYaml(text, options);
}

interface YamlComment {
  /** The pointer of the node the comment is attached to */
  readonly pointer: string;
  /** The comment text without `#` (one entry per attached comment block) */
  readonly text: string;
}

interface Commented {
  readonly commentBefore?: string | null;
  readonly comment?: string | null;
}

function commented(node: unknown): Commented {
  return isNode(node) ? node : {};
}

function push(out: YamlComment[], pointer: string, ...texts: readonly (string | null | undefined)[]): void {
  for (const text of texts) if (typeof text === 'string' && text.trim() !== '') out.push({ pointer, text });
}

function keyText(key: unknown): string {
  return isScalar(key) ? String(key.value) : String(key);
}

/** Where a value's leading comment belongs: a collection's precedes its first child (the library keeps it there). */
function leadPointer(value: unknown, at: string): string {
  if (isMap(value) && value.items[0] !== undefined) return childPointer(at, keyText(value.items[0].key));
  return isSeq(value) && value.items.length > 0 ? childPointer(at, 0) : at;
}

function walkComments(out: YamlComment[], node: unknown, pointer: string): void {
  if (isMap(node))
    for (const pair of node.items) {
      const at = childPointer(pointer, keyText(pair.key));
      const key = commented(pair.key);
      const value = commented(pair.value);
      push(out, at, key.commentBefore, key.comment);
      push(out, leadPointer(pair.value, at), value.commentBefore);
      walkComments(out, pair.value, at);
      push(out, at, value.comment);
    }
  if (isSeq(node))
    for (const [index, item] of node.items.entries()) {
      const at = childPointer(pointer, index);
      push(out, at, commented(item).commentBefore, commented(item).comment);
      walkComments(out, item, at);
    }
}

/** Every comment of a YAML text, in text order. A text that does not parse has none. */
export function oracleYamlComments(text: string): YamlComment[] {
  const document = parseDocument(text, { version: '1.2', uniqueKeys: false });
  const out: YamlComment[] = [];
  const contents: unknown = document.contents;
  push(out, '', document.commentBefore);
  push(out, leadPointer(contents, ''), commented(contents).commentBefore);
  walkComments(out, contents, '');
  push(out, '', commented(contents).comment, document.comment);
  return out;
}

/** The comments of `before` that `after` no longer holds (compared by text, each occurrence once). */
export function oracleLostComments(before: string, after: string): YamlComment[] {
  const left = new Map<string, number>();
  for (const comment of oracleYamlComments(after)) left.set(comment.text, (left.get(comment.text) ?? 0) + 1);
  return oracleYamlComments(before).filter((comment) => {
    const count = left.get(comment.text) ?? 0;
    left.set(comment.text, count - 1);
    return count <= 0;
  });
}
