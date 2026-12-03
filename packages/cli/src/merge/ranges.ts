/**
 * Line blocks of a canonical text by identity path: every map entry and array element owns the lines from its key (or
 * dash), with the comment lines right above it at the same indentation, up to the line before its next sibling (or
 * the end of its parent). These are the "smallest canonical YAML blocks" conflict markers surround (AD §12.2 step 6).
 */
import { isMap, isNode, isSeq, LineCounter, parseDocument } from 'yaml';
import { ROOT_CONTEXTS, type RootKind } from '../oas/index.ts';
import { zip, type Json } from '../util/index.ts';
import { childVisits, rootPlace, type Visit } from './places.ts';

/** 0-based, inclusive line indexes. */
export interface Block {
  readonly start: number;
  readonly end: number;
}

export interface BlockMap {
  readonly lines: readonly string[];
  /** The body: every line after the generated-file header */
  readonly body: Block;
  readonly blocks: ReadonlyMap<string, Block>;
  /** Parent identity path of each block */
  readonly parents: ReadonlyMap<string, string>;
}

interface Start {
  readonly path: string;
  readonly start: number;
}

interface Builder {
  readonly lines: readonly string[];
  readonly offset: number;
  readonly counter: LineCounter;
  /** Children of each path in document order */
  readonly children: Map<string, Start[]>;
  readonly parents: Map<string, string>;
}

/** The line at an index, `''` outside the text. */
export function lineAt(lines: readonly string[], index: number): string {
  return lines.slice(index, index + 1).join('');
}

/** The source offset of a parsed node, `0` for anything without a range. */
export function rangeStart(node: unknown): number {
  return isNode(node) ? (node.range?.[0] ?? 0) : 0;
}

function indentation(line: string): number {
  return line.length - line.trimStart().length;
}

/** The first line of an entry, moved up over the comment lines directly above it at the same indentation. */
function entryStart(builder: Builder, node: unknown): number {
  let start = builder.counter.linePos(rangeStart(node)).line - 1 + builder.offset;
  const indent = indentation(lineAt(builder.lines, start));
  while (start > builder.offset && isCommentLine(lineAt(builder.lines, start - 1), indent)) start -= 1;
  return start;
}

function isCommentLine(line: string, indent: number): boolean {
  return line.trimStart().startsWith('#') && indentation(line) === indent;
}

function note(builder: Builder, visit: Visit, node: unknown, parent: string): void {
  const path = visit.place.path;
  const siblings = builder.children.get(parent) ?? [];
  siblings.push({ path, start: entryStart(builder, node) });
  builder.children.set(parent, siblings);
  builder.parents.set(path, parent);
}

function walk(builder: Builder, node: unknown, visit: Visit): void {
  if (isMap(node)) {
    for (const [pair, child] of zip(node.items, childVisits(visit))) {
      note(builder, child, pair.key, visit.place.path);
      walk(builder, pair.value, child);
    }
  } else if (isSeq(node)) {
    for (const [item, child] of zip(node.items, childVisits(visit))) {
      note(builder, child, item, visit.place.path);
      walk(builder, item, child);
    }
  }
}

function assignEnds(builder: Builder, parent: string, end: number, out: Map<string, Block>): void {
  const children = builder.children.get(parent) ?? [];
  for (const [index, { path, start }] of children.entries()) {
    const next = children[index + 1];
    const last = Math.max(start, next === undefined ? end : next.start - 1);
    out.set(path, { start, end: last });
    assignEnds(builder, path, last, out);
  }
}

/** The blocks of a canonical text of `value` (`header`: the text starts with the generated-file header line). */
export function blockMap(text: string, value: Json, root: RootKind, header: boolean): BlockMap {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const offset = header ? 1 : 0;
  const counter = new LineCounter();
  const document = parseDocument(lines.slice(offset).join('\n'), { version: '1.2', lineCounter: counter });
  const builder: Builder = { lines, offset, counter, children: new Map(), parents: new Map() };
  walk(builder, document.contents, { place: rootPlace(root), context: ROOT_CONTEXTS[root], value });
  const blocks = new Map<string, Block>();
  const body = { start: offset, end: lines.length - 1 };
  assignEnds(builder, '', body.end, blocks);
  return { lines, body, blocks, parents: builder.parents };
}
