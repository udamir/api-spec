import { Document, isAlias, isCollection, isMap, isPair, isScalar, isSeq, LineCounter, parseDocument, Scalar, visit, type Node } from 'yaml';
import { splitHeader, type HeaderBlock } from './header.ts';

export interface Range { startLine: number; startCol: number; endLine: number; endCol: number }

export interface ParseDiagnostic {
  rule: 'IN-001' | 'IN-002' | 'IN-003' | 'IN-004';
  message: string;
  range?: Range;
  related?: Range[];
}

export interface ParsedYaml {
  doc: Document.Parsed;
  header: HeaderBlock;
  lineCounter: LineCounter;
  /** Line offset of the body (header lines). */
  lineOffset: number;
  diagnostics: ParseDiagnostic[];
  ok: boolean;
  rangeOf(node: Node | undefined): Range | undefined;
}

export const MAX_DEPTH = 256;
const MARKER_RE = /^(<{7,} |={7,}$|>{7,} |\|{7,} )/;

export function findConflictMarkers(text: string): number[] {
  const out: number[] = [];
  text.split('\n').forEach((l, i) => {
    if (MARKER_RE.test(l) || /^<{7,}$|^>{7,}$/.test(l)) out.push(i + 1);
  });
  return out;
}

/** Strict parse of an owned YAML file (DD §6.3.1). */
export function parseYaml(text: string): ParsedYaml {
  const diagnostics: ParseDiagnostic[] = [];
  const markers = findConflictMarkers(text);
  const { header, body } = splitHeader(text);
  const lineCounter = new LineCounter();
  const doc = parseDocument(body, { keepSourceTokens: true, uniqueKeys: true, prettyErrors: false, lineCounter, strict: true, version: '1.2' });
  const lineOffset = header.lineCount;
  const rangeFromOffsets = (a: number, b: number): Range => {
    const s = lineCounter.linePos(a);
    const e = lineCounter.linePos(b);
    return { startLine: s.line + lineOffset, startCol: s.col, endLine: e.line + lineOffset, endCol: e.col };
  };
  const rangeOf = (n: Node | undefined): Range | undefined => (n?.range ? rangeFromOffsets(n.range[0], n.range[1]) : undefined);

  if (markers.length) {
    diagnostics.push({ rule: 'IN-004', message: 'conflict-markers', range: { startLine: markers[0]!, startCol: 1, endLine: markers[markers.length - 1]!, endCol: 1 }, related: markers.map((l) => ({ startLine: l, startCol: 1, endLine: l, endCol: 1 })) });
    return { doc, header, lineCounter, lineOffset, diagnostics, ok: false, rangeOf };
  }
  for (const e of doc.errors) {
    const dup = e.code === 'DUPLICATE_KEY';
    diagnostics.push({ rule: dup ? 'IN-002' : 'IN-001', message: e.code, range: rangeFromOffsets(e.pos[0], e.pos[1]) });
  }
  if (diagnostics.some((d) => d.rule === 'IN-002')) {
    // E-01 fix: IN-002 carries the range of every earlier definition of the duplicated key (DD §6.3.1)
    visit(doc, {
      Map(_k, m) {
        const seen = new Map<string, Node[]>();
        for (const p of m.items) {
          if (!isScalar(p.key)) continue;
          const k = String(p.key.value);
          const prev = seen.get(k) ?? [];
          if (prev.length) {
            const r = rangeOf(p.key as Node);
            const d = diagnostics.find((x) => x.rule === 'IN-002' && x.range && r && x.range.startLine === r.startLine && x.range.startCol === r.startCol);
            if (d) d.related = prev.map((n) => rangeOf(n)!).filter(Boolean);
          }
          seen.set(k, [...prev, p.key as Node]);
        }
      },
    });
  }
  if (doc.errors.length === 0) {
    // one document only
    if (/^---\s*$/m.test(body.replace(/^---\s*\n/, '')) || /^\.\.\.\s*$/m.test(body)) {
      diagnostics.push({ rule: 'IN-001', message: 'multiple-documents' });
    }
    // duplicate-key related ranges and JSON-compatibility checks
    const depthOf = new Map<Node, number>();
    visit(doc, {
      Alias(_k, n) { diagnostics.push({ rule: 'IN-003', message: 'alias-not-allowed', range: rangeOf(n as Node) }); },
      Node(_k, n, path) {
        const node = n as Node;
        if ((node as { anchor?: string }).anchor) diagnostics.push({ rule: 'IN-003', message: 'anchor-not-allowed', range: rangeOf(node) });
        const tag = (node as { tag?: string }).tag;
        if (tag && !/^tag:yaml\.org,2002:(str|int|float|bool|null|map|seq)$/.test(tag)) diagnostics.push({ rule: 'IN-003', message: 'custom-tag', range: rangeOf(node) });
        let d = 0;
        for (const p of path) if (isCollection(p as Node)) d++;
        depthOf.set(node, d);
        if (d > MAX_DEPTH) { diagnostics.push({ rule: 'IN-003', message: 'nesting-too-deep', range: rangeOf(node) }); return visit.BREAK; }
        if (isScalar(node)) {
          const v = node.value;
          if (typeof v === 'number' && !Number.isFinite(v)) diagnostics.push({ rule: 'IN-003', message: 'non-finite-number', range: rangeOf(node) });
          if (typeof v === 'bigint') diagnostics.push({ rule: 'IN-003', message: 'bigint', range: rangeOf(node) });
        }
        return undefined;
      },
      Pair(_k, p) {
        if (isPair(p) && isScalar(p.key)) {
          const kv = p.key.value;
          if (typeof kv === 'number' || typeof kv === 'boolean' || kv === null) {
            // E-01 fix: keys must be strings (DD §6.3.1); report, then normalize so the value stays usable
            diagnostics.push({ rule: 'IN-003', message: 'non-string-key', range: rangeOf(p.key as Node) });
            p.key.value = String(kv);
            p.key.type = undefined;
          }
        } else if (isPair(p) && !isScalar(p.key)) {
          diagnostics.push({ rule: 'IN-003', message: 'non-scalar-key' });
        }
      },
    });
  }
  if (doc.errors.length === 0) attachLeadingComments(doc);
  const ok = diagnostics.length === 0;
  return { doc, header, lineCounter, lineOffset, diagnostics, ok, rangeOf };
}

export function toValue(p: ParsedYaml): unknown {
  return p.doc.toJS({ maxAliasCount: 0 });
}

export { isMap, isSeq, isScalar, isPair, isAlias, Scalar };

/**
 * E-02 fix: eemeli/yaml attaches a comment line above the first entry of a nested block collection to the collection
 * (`commentBefore` of the map or sequence), not to the entry. Move it to the first entry (its key for a map), so that
 * ordering, insertion before the entry, removal and moves keep the comment with the entry it describes. Output bytes
 * are unchanged: both places print on the line above the first entry.
 */
export function attachLeadingComments(doc: Document): void {
  visit(doc, {
    Node(_k, n) {
      const node = n as Node & { commentBefore?: string | null };
      if (node === doc.contents || !isCollection(node) || !node.commentBefore || node.flow) return;
      const first = node.items[0] as unknown;
      const target = (isPair(first) ? first.key : first) as (Node & { commentBefore?: string | null }) | undefined;
      if (!target || typeof target !== 'object') return;
      target.commentBefore = target.commentBefore ? `${node.commentBefore}\n${target.commentBefore}` : node.commentBefore;
      node.commentBefore = null;
    },
  });
}
