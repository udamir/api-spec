/**
 * Strict YAML parse with ranges (AD §11.2 step 1). A file must be one YAML 1.2 document within the JSON data model:
 * syntax errors and extra documents are IN-001, repeated keys IN-002 (the first definition is kept), aliases, anchors,
 * tags outside the core schema, non-string or complex keys, non-finite numbers, inexact integers and excessive nesting
 * IN-003, conflict markers IN-004 (checked first, on the text). The reading is `@aspec/yaml`'s `parseDocument` in its
 * JSON model (yaml 2's typing of the core schema, the findings and ranges the CLI had on yaml 2.9.1); every node's
 * range by pointer is looked up in the document when it is asked for.
 */
import { parseDocument, type Span, type YamlDocument, type YamlIssue } from '@aspec/yaml';
import { CORE_REGISTRY, createFinding, type Finding, type RelatedLocation, type SourceRange } from '../report/index.ts';
import {
  childPointer,
  containerEntries,
  isJsonArray,
  isJsonObject,
  optional,
  parsePointer,
  type Json,
  type TemplateVars,
} from '../util/index.ts';
import { hasHeader } from './header.ts';

/** Deepest collection nesting a file may have (`@aspec/yaml`'s JSON model limit). */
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
const INDEX = /^(?:0|[1-9]\d*)$/;

/** The IN-003 template of each JSON-model warning whose code is not its template name, with its variables. */
const IN003: Readonly<Partial<Record<string, { readonly template: string; readonly vars?: TemplateVars }>>> = {
  'inexact-integer': { template: 'unsafe-integer' },
  'too-deep': { template: 'too-deep', vars: { limit: MAX_YAML_DEPTH } },
};

interface Context {
  readonly file: string | undefined;
  readonly findings: Finding[];
}

function rangeOf(span: Span): SourceRange {
  return { startLine: span.line, startColumn: span.column, endLine: span.endLine, endColumn: span.endColumn };
}

function related(ctx: Context, spans: readonly Span[], role: string): RelatedLocation[] {
  return spans.map((span) => ({ ...optional('file', ctx.file), range: rangeOf(span), role }));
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

/** Line ranges of conflict-marker lines. */
export function conflictMarkerLines(text: string): number[] {
  return text.split('\n').flatMap((line, index) => (MARKER.test(line) ? [index + 1] : []));
}

function markerFindings(ctx: Context, first: YamlIssue, rest: readonly YamlIssue[]): void {
  const others = rest.map((marker) => marker.span);
  ctx.findings.push(
    createFinding(CORE_REGISTRY.require('IN-004'), {
      template: 'conflict-markers',
      vars: { count: rest.length + 1 },
      ...optional('file', ctx.file),
      range: rangeOf(first.span),
      related: related(ctx, others, 'conflict-marker'),
    }),
  );
}

/** IN-004, IN-001 `multiple-documents` or IN-001 `syntax` findings for a document with errors. */
function errorFindings(ctx: Context, errors: readonly YamlIssue[]): void {
  const [marker, ...markers] = errors.filter((error) => error.code === 'conflict-marker');
  if (marker !== undefined) return markerFindings(ctx, marker, markers);
  const extra = errors.find((error) => error.code === 'extra-document');
  if (extra !== undefined) return report(ctx, 'IN-001', { template: 'multiple-documents', range: rangeOf(extra.span) });
  for (const error of errors) report(ctx, 'IN-001', { template: 'syntax', range: rangeOf(error.span) });
}

/** IN-002 for a repeated key (the earlier definitions related), IN-003 for the JSON model's other warnings. */
function warningFinding(ctx: Context, warning: YamlIssue): void {
  if (warning.code === 'duplicate-key') {
    ctx.findings.push(
      createFinding(CORE_REGISTRY.require('IN-002'), {
        template: 'duplicate-key',
        ...optional('file', ctx.file),
        range: rangeOf(warning.span),
        /* v8 ignore next -- a `duplicate-key` warning always names the earlier definitions */
        related: related(ctx, warning.related ?? [], 'previous-definition'),
      }),
    );
    return;
  }
  const { template, vars } = IN003[warning.code] ?? { template: warning.code };
  report(ctx, 'IN-003', { template, ...optional('vars', vars), range: rangeOf(warning.span) });
}

/** The path of the node at `pointer` in the value (array indices as numbers), or `undefined` when there is none. */
function pathOf(value: Json, pointer: string): (string | number)[] | undefined {
  const segments = parsePointer(pointer);
  if (segments === undefined) return undefined;
  const path: (string | number)[] = [];
  let node: Json | undefined = value;
  for (const segment of segments) {
    if (isJsonArray(node) && INDEX.test(segment)) {
      path.push(Number(segment));
      node = node[Number(segment)];
    } else if (isJsonObject(node) && Object.hasOwn(node, segment)) {
      path.push(segment);
      node = node[segment];
    } else return undefined;
  }
  return node === undefined ? undefined : path;
}

/**
 * The ranges of a document's nodes by pointer, read from the document when asked for: a lookup is a walk down the
 * pointer, and the whole map is built only when iterated (a node before its children, members in the value's key
 * order).
 */
class DocumentRanges implements ReadonlyMap<string, SourceRange> {
  readonly #document: YamlDocument;
  readonly #value: Json;
  #all: Map<string, SourceRange> | undefined;

  constructor(document: YamlDocument, value: Json) {
    this.#document = document;
    this.#value = value;
  }

  get(pointer: string): SourceRange | undefined {
    const path = pathOf(this.#value, pointer);
    const span = path === undefined ? undefined : this.#document.locate(path);
    return span === undefined ? undefined : rangeOf(span);
  }

  has(pointer: string): boolean {
    return this.get(pointer) !== undefined;
  }

  get size(): number {
    return this.#map().size;
  }

  forEach(callback: (value: SourceRange, key: string, map: ReadonlyMap<string, SourceRange>) => void): void {
    for (const [key, value] of this.#map()) callback(value, key, this);
  }

  entries(): MapIterator<[string, SourceRange]> {
    return this.#map().entries();
  }

  keys(): MapIterator<string> {
    return this.#map().keys();
  }

  values(): MapIterator<SourceRange> {
    return this.#map().values();
  }

  [Symbol.iterator](): MapIterator<[string, SourceRange]> {
    return this.#map().entries();
  }

  #map(): Map<string, SourceRange> {
    if (this.#all !== undefined) return this.#all;
    const all = new Map<string, SourceRange>();
    const root = this.#document.locate([]);
    if (root !== undefined) all.set('', rangeOf(root));
    this.#collect(all, { value: this.#value, pointer: '', path: [] });
    this.#all = all;
    return all;
  }

  /** Every node below `at`, in document order (a node before its children). */
  #collect(out: Map<string, SourceRange>, at: { value: Json; pointer: string; path: (string | number)[] }): void {
    for (const [key, value] of containerEntries(at.value)) {
      const path = [...at.path, key];
      const pointer = childPointer(at.pointer, key);
      const span = this.#document.locate(path);
      /* v8 ignore next -- every node of the value is a node of the document */
      if (span !== undefined) out.set(pointer, rangeOf(span));
      this.#collect(out, { value, pointer, path });
    }
  }
}

const NO_RANGES: ReadonlyMap<string, SourceRange> = new Map();

/**
 * The document's value, which the JSON model reads as JSON data only (objects with own keys, arrays, strings, finite
 * numbers, booleans and null), typed as such without a second walk over it.
 */
function jsonOf(document: YamlDocument): Json {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the JSON model's data is JSON by its contract
  return document.data as Json;
}

/** Parses one strict YAML document; never throws for bad input (findings say what is wrong). */
export function parseYaml(text: string, options: ParseOptions = {}): ParsedYaml {
  const ctx: Context = { file: options.file, findings: [] };
  const document = parseDocument(text, { jsonModel: true, duplicateKeys: 'first' });
  const header = hasHeader(text);
  if (document.errors.length > 0) {
    errorFindings(ctx, document.errors);
    return { ok: false, value: null, findings: ctx.findings, ranges: NO_RANGES, hasHeader: header };
  }
  for (const warning of document.warnings) warningFinding(ctx, warning);
  const value = jsonOf(document);
  const ranges = new DocumentRanges(document, value);
  return { ok: ctx.findings.length === 0, value, findings: ctx.findings, ranges, hasHeader: header };
}

const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Decodes UTF-8 (a BOM is dropped) and parses; invalid UTF-8 is IN-001 `encoding`. */
export function parseYamlBytes(bytes: Uint8Array, options: ParseOptions = {}): ParsedYaml {
  let text: string;
  try {
    text = UTF8.decode(bytes);
  } catch {
    const ctx: Context = { file: options.file, findings: [] };
    report(ctx, 'IN-001', { template: 'encoding' });
    return { ok: false, value: null, findings: ctx.findings, ranges: NO_RANGES, hasHeader: false };
  }
  return parseYaml(text, options);
}
