/**
 * Conflict markers (AD §12.2 step 6). The three variants of a merge (every open conflict decided for `current`, for
 * `base`, for `incoming`) are canonical texts that differ only at the conflicts. Each conflict's block is the smallest
 * map entry or array element around it that exists in the `current` text; overlapping or adjacent blocks form one
 * region, written as standard git markers in diff3 style. The composition is verified: taking any side of every
 * region must give that side's canonical text byte for byte (so each side is valid YAML); a region that fails grows
 * to the enclosing entry, up to the whole file.
 */
import { zip } from '../util/index.ts';
import { ancestorPaths } from './places.ts';
import type { Block, BlockMap } from './ranges.ts';
import { markerBlock } from './text.ts';
import type { LineSpan } from './types.ts';

/** Anchor of a region covering the whole file, header included. */
export const WHOLE = '\u0000whole';

export interface RenderAnchor {
  readonly anchor: string;
  /** Derived content: the markers say to run `aspec rebase` */
  readonly derived: boolean;
}

export interface RenderInput {
  readonly current: BlockMap;
  readonly base: BlockMap;
  readonly incoming: BlockMap;
  /** One anchor per conflict, in conflict order */
  readonly anchors: readonly RenderAnchor[];
  readonly markerSize: number;
  /** Marker note of regions holding derived content */
  readonly note: string;
}

export interface Rendered {
  readonly text: string;
  /** Marker span (1-based lines) of each conflict, in conflict order */
  readonly spans: readonly LineSpan[];
}

interface Region {
  start: number;
  end: number;
  readonly anchors: Set<string>;
}

/** The blocks of some anchors in one text (anchors without a block there are skipped). */
function blocksOf(map: BlockMap, anchors: Iterable<string>): Block[] {
  return [...anchors].flatMap((anchor) => {
    if (anchor === WHOLE) return [{ start: 0, end: map.lines.length - 1 }];
    const block = anchor === '' ? map.body : map.blocks.get(anchor);
    return block === undefined ? [] : [block];
  });
}

/** The nearest proper ancestor of an anchor that has a block in the `current` text (`''`: the body). */
function climb(current: BlockMap, anchor: string): string {
  return ancestorPaths(anchor).findLast((path) => current.blocks.has(path)) ?? '';
}

function presentAnchor(current: BlockMap, anchor: string): string {
  return anchor === '' || current.blocks.has(anchor) ? anchor : climb(current, anchor);
}

function regionsOf(current: BlockMap, anchors: ReadonlySet<string>): Region[] {
  const regions = [...anchors]
    .flatMap((anchor) => blocksOf(current, [anchor]).map((block) => ({ ...block, anchors: new Set([anchor]) })))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out: Region[] = [];
  for (const region of regions) {
    const last = out.at(-1);
    if (last !== undefined && region.start <= last.end + 1) {
      last.end = Math.max(last.end, region.end);
      for (const anchor of region.anchors) last.anchors.add(anchor);
    } else out.push(region);
  }
  return out;
}

/** The lines of a region in one variant: from the first to the last line of its anchors present there. */
function variantLines(map: BlockMap, region: Region): readonly string[] {
  const blocks = blocksOf(map, region.anchors);
  if (blocks.length === 0) return [];
  const start = Math.min(...blocks.map((block) => block.start));
  const end = Math.max(...blocks.map((block) => block.end));
  return map.lines.slice(start, end + 1);
}

function differs(taken: readonly string[], lines: readonly string[], at: number): boolean {
  return taken.some((line, offset) => line !== lines[at + offset]);
}

/** Index of the first region where taking one variant's side does not give that variant's text, or `-1`. */
function firstBadRegion(input: RenderInput, regions: readonly Region[], variant: BlockMap): number {
  let at = 0;
  let previous = 0;
  for (const [index, region] of regions.entries()) {
    const taken = [...input.current.lines.slice(previous, region.start), ...variantLines(variant, region)];
    if (differs(taken, variant.lines, at)) return index;
    at += taken.length;
    previous = region.end + 1;
  }
  const rest = input.current.lines.slice(previous);
  return at + rest.length === variant.lines.length && !differs(rest, variant.lines, at) ? -1 : regions.length - 1;
}

/** Every conflict of a failing region moves its block up to the enclosing entry (the body grows to the file). */
function enlarge(current: BlockMap, anchors: string[], region: Region): void {
  for (const [index, anchor] of anchors.entries()) {
    if (region.anchors.has(anchor)) anchors[index] = anchor === '' ? WHOLE : climb(current, anchor);
  }
}

function compose(input: RenderInput, regions: readonly Region[], anchors: readonly string[]): Rendered {
  const derived = new Set(zip(input.anchors, anchors).flatMap(([entry, anchor]) => (entry.derived ? [anchor] : [])));
  const out: string[] = [];
  /** Every anchor lies in exactly one region, so every span below is replaced */
  const spans: LineSpan[] = anchors.map(() => ({ start: 0, end: 0 }));
  let previous = 0;
  for (const region of regions) {
    out.push(...input.current.lines.slice(previous, region.start));
    const marked = [...region.anchors].some((anchor) => derived.has(anchor));
    const block = markerBlock(marked ? { size: input.markerSize, note: input.note } : { size: input.markerSize }, {
      current: variantLines(input.current, region),
      base: variantLines(input.base, region),
      incoming: variantLines(input.incoming, region),
    });
    const span = { start: out.length + 1, end: out.length + block.length };
    for (const [index, anchor] of anchors.entries()) if (region.anchors.has(anchor)) spans[index] = span;
    out.push(...block);
    previous = region.end + 1;
  }
  out.push(...input.current.lines.slice(previous));
  return { text: `${out.join('\n')}\n`, spans };
}

/** The merged text with marker regions around every conflict. */
export function renderConflicts(input: RenderInput): Rendered {
  const anchors = input.anchors.map((entry) => presentAnchor(input.current, entry.anchor));
  let regions = regionsOf(input.current, new Set(anchors));
  for (let bad = badRegion(input, regions); bad !== undefined; bad = badRegion(input, regions)) {
    enlarge(input.current, anchors, bad);
    regions = regionsOf(input.current, new Set(anchors));
  }
  return compose(input, regions, anchors);
}

function badRegion(input: RenderInput, regions: readonly Region[]): Region | undefined {
  const bad = [input.base, input.incoming]
    .map((variant) => firstBadRegion(input, regions, variant))
    .filter((index) => index >= 0);
  return regions[Math.min(...bad)];
}
