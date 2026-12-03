/**
 * Line blocks of a canonical text by identity path: every map entry and array element owns the lines from its key (or
 * dash), with the comment lines right above it at the same indentation, up to the line before its next sibling (or
 * the end of its parent). These are the "smallest canonical YAML blocks" conflict markers surround (AD §12.2 step 6).
 */
import { isMap, isNode, isSeq, LineCounter, parseDocument } from 'yaml';
import { ROOT_CONTEXTS, type RootKind } from '../oas/index.ts';
import { zip, type Json } from '../util/index.ts';
import { readCanonical, type LineNode } from './canonical.ts';
import { childVisits, rootPlace, type Visit } from './places.ts';

/** 0-based, inclusive line indexes. */
export interface Block {
  readonly start: number;
  readonly end: number;
}

/** The block of an identity path (a `Map` satisfies it). */
export interface BlockLookup {
  get(path: string): Block | undefined;
  has(path: string): boolean;
}

export interface BlockMap {
  readonly lines: readonly string[];
  /** The body: every line after the generated-file header */
  readonly body: Block;
  readonly blocks: BlockLookup;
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
  const siblings = builder.children.get(parent) ?? [];
  siblings.push({ path: visit.place.path, start: entryStart(builder, node) });
  builder.children.set(parent, siblings);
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

/** One node on the way down a path: its recorded lines, its visit and the last line of its block. */
interface Level {
  readonly node: LineNode;
  readonly visit: Visit;
  readonly end: number;
}

interface Descent {
  /** Line index of the body's first line (the header line comes before it) */
  readonly offset: number;
  readonly visitsOf: (visit: Visit) => readonly Visit[];
}

/** The child of a level that is `path` or an ancestor of it, with its block; `undefined` when there is none. */
function childOnPath(level: Level, path: string, descent: Descent): (Level & { readonly block: Block }) | undefined {
  const visits = descent.visitsOf(level.visit);
  const index = visits.findIndex((child) => path === child.place.path || path.startsWith(`${child.place.path}/`));
  const node = level.node.items[index];
  const visit = visits[index];
  if (node === undefined || visit === undefined) return undefined;
  const next = level.node.items[index + 1];
  const start = node.line + descent.offset;
  const end = Math.max(start, next === undefined ? level.end : next.line + descent.offset - 1);
  return { node, visit, end, block: { start, end } };
}

function locate(top: Level, path: string, descent: Descent): Block | undefined {
  let level: Level | undefined = top;
  while (level !== undefined) {
    const child = childOnPath(level, path, descent);
    if (child?.visit.place.path === path) return child.block;
    level = child;
  }
  return undefined;
}

/**
 * The blocks of a canonical text, found on demand: rendering asks for a few conflicts and their ancestors, so only the
 * nodes on those paths get their children's identity paths computed (once each), never the whole tree.
 */
function canonicalBlocks(top: Level, offset: number): BlockLookup {
  const found = new Map<string, Block | undefined>();
  const children = new Map<string, readonly Visit[]>();
  const visitsOf = (visit: Visit): readonly Visit[] => {
    const known = children.get(visit.place.path) ?? childVisits(visit);
    children.set(visit.place.path, known);
    return known;
  };
  const get = (path: string): Block | undefined => {
    if (!found.has(path)) found.set(path, locate(top, path, { offset, visitsOf }));
    return found.get(path);
  };
  return { get, has: (path) => get(path) !== undefined };
}

/**
 * The blocks of a canonical text of `value` (`header`: the text starts with the generated-file header line). A text
 * without comments is read by the linear canonical reader and its blocks found on demand; one with comments is parsed
 * by the library, for the comment lines above entries.
 */
export function blockMap(text: string, value: Json, root: RootKind, header: boolean): BlockMap {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const offset = header ? 1 : 0;
  const source = lines.slice(offset).join('\n');
  const visit = { place: rootPlace(root), context: ROOT_CONTEXTS[root], value };
  const body = { start: offset, end: lines.length - 1 };
  const canonical = readCanonical(source);
  if (canonical !== undefined)
    return { lines, body, blocks: canonicalBlocks({ node: canonical.root, visit, end: body.end }, offset) };
  const counter = new LineCounter();
  const builder: Builder = { lines, offset, counter, children: new Map() };
  // the text was parsed strictly before: the library's repeated-key check (quadratic per map) adds nothing
  const document = parseDocument(source, { version: '1.2', lineCounter: counter, uniqueKeys: false });
  walk(builder, document.contents, visit);
  const blocks = new Map<string, Block>();
  assignEnds(builder, '', body.end, blocks);
  return { lines, body, blocks };
}
