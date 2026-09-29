import { isMap, isScalar, isSeq, type Document, type Node, type Pair } from 'yaml';
import { childContext, elementContext, elementId, joinElement, joinKey } from '../oas/context.ts';
import { hintOf } from '../normalize/order.ts';
import { parseYaml } from './parse.ts';
import { serializeDoc, type HeaderInput } from './serialize.ts';

/** Line extent of one node in canonical output (DD §6.3.4). Lines are 1-based and include the header offset. */
export interface LineMapEntry { start: number; end: number; block: boolean }
export type LineMap = Map<string, LineMapEntry>;

function keyOf(p: Pair): string {
  return isScalar(p.key) ? String(p.key.value) : String(p.key);
}

function jsOf(n: unknown): unknown {
  return n && typeof (n as Node).toJSON === 'function' ? (n as Node).toJSON() : n;
}

/**
 * Map every node of a YAML text to its first and last line, keyed by identity path (DD §6.2.3).
 * A map entry starts at its key's line; a sequence element starts at its `- ` line. `end` is the last line of the
 * value, including the content lines of a block scalar. `block` is true when the value is a block scalar.
 * The root node has the identity path "".
 */
export function lineMap(text: string, rootCtx: string): LineMap {
  const parsed = parseYaml(text);
  return lineMapOfDoc(parsed.doc, rootCtx, parsed.lineOffset, (off) => parsed.lineCounter.linePos(off).line);
}

/** Line map of an already parsed document; `lineOf` maps a body offset to a 1-based body line. */
export function lineMapOfDoc(doc: Document, rootCtx: string, lineOffset: number, lineOf: (offset: number) => number): LineMap {
  const out: LineMap = new Map();
  const endLine = (n: Node | null | undefined, fallback: number): number => {
    const r = n?.range;
    if (!r) return fallback;
    let pos = r[1];
    if (pos > r[0]) pos = pos - 1; // last character of the value (a trailing newline belongs to the previous line)
    return lineOf(pos) + lineOffset;
  };
  const startLine = (n: Node | null | undefined): number | undefined => (n?.range ? lineOf(n.range[0]) + lineOffset : undefined);
  const isBlock = (n: unknown) => isScalar(n) && (n.type === 'BLOCK_LITERAL' || n.type === 'BLOCK_FOLDED');

  const walk = (node: unknown, ctx: string, path: string) => {
    if (isMap(node)) {
      for (const it of node.items) {
        const p = it as Pair;
        const k = keyOf(p);
        const v = p.value as Node | null;
        const c = childContext(ctx, k, hintOf(v));
        const id = joinKey(path, k);
        const s = startLine(p.key as Node) ?? startLine(v) ?? 0;
        out.set(id, { start: s, end: Math.max(s, endLine(v, s)), block: isBlock(v) });
        walk(v, c, id);
      }
    } else if (isSeq(node)) {
      node.items.forEach((el, i) => {
        const js = jsOf(el);
        const c = elementContext(ctx, i, hintOf(el));
        const id = joinElement(path, elementId(ctx, js, i));
        const s = startLine(el as Node) ?? 0;
        out.set(id, { start: s, end: Math.max(s, endLine(el as Node, s)), block: isBlock(el) });
        walk(el, c, id);
      });
    }
  };
  const root = doc.contents as Node | null;
  if (root) {
    const s = startLine(root) ?? 1 + lineOffset;
    out.set('', { start: s, end: endLine(root, s), block: isBlock(root) });
    walk(root, rootCtx, '');
  }
  return out;
}

/** Canonical serialization plus its line map (the serializer's R5 contract). */
export function serializeWithLineMap(doc: Document, rootCtx: string, header: HeaderInput = {}): { text: string; lines: LineMap } {
  const text = serializeDoc(doc, rootCtx, header);
  return { text, lines: lineMap(text, rootCtx) };
}
