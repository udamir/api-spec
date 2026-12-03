/**
 * Line-level three-way merges with node-diff3 (pinned 3.2.1): text fields and comments (AD §12.2 step 4, MG-007) and
 * the text fallback of a whole file (MG-009) when git is not available.
 */
import { diff3MergeRegions, type IRegion } from 'node-diff3';

interface Texts {
  readonly base: string;
  readonly current: string;
  readonly incoming: string;
}

/** A region both sides agree on (`ok`), or where they change overlapping lines differently. */
type Block =
  | { readonly ok: readonly string[] }
  | { readonly current: readonly string[]; readonly base: readonly string[]; readonly incoming: readonly string[] };

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

function blockOf(region: IRegion<string>): Block {
  if (region.stable) return { ok: region.bufferContent };
  const { aContent: current, oContent: base, bContent: incoming } = region;
  return sameLines(current, incoming) ? { ok: current } : { current, base, incoming };
}

/** diff3 regions of three texts by line; both sides making the same change is no conflict. */
function lines(text: string): string[] {
  return text.split('\n');
}

function lineBlocks(texts: Texts): Block[] {
  return diff3MergeRegions(lines(texts.current), lines(texts.base), lines(texts.incoming)).map(blockOf);
}

/** The merged text, or `undefined` when the two sides change overlapping lines. */
export function mergeText(base: string, current: string, incoming: string): string | undefined {
  const out: string[] = [];
  for (const block of lineBlocks({ base, current, incoming })) {
    if (!('ok' in block)) return undefined;
    out.push(...block.ok);
  }
  return out.join('\n');
}

/** Marker labels and width of conflict blocks. */
export interface MarkerStyle {
  /** Number of marker characters (git's `%L`, default 7) */
  readonly size: number;
  /** Text after the opening and closing markers, appended to the role labels */
  readonly note?: string;
}

export const DEFAULT_MARKER_SIZE = 7;

/** One conflict block in diff3 style: current, base, incoming, labelled by role. */
export function markerBlock(
  style: MarkerStyle,
  sides: {
    readonly current: readonly string[];
    readonly base: readonly string[];
    readonly incoming: readonly string[];
  },
): string[] {
  const note = style.note === undefined ? '' : ` ${style.note}`;
  return [
    `${'<'.repeat(style.size)} current${note}`,
    ...sides.current,
    `${'|'.repeat(style.size)} base`,
    ...sides.base,
    '='.repeat(style.size),
    ...sides.incoming,
    `${'>'.repeat(style.size)} incoming${note}`,
  ];
}

export interface LineMergeResult {
  readonly text: string;
  readonly clean: boolean;
}

/**
 * Line merge of a whole file. Overlapping changes become marker blocks, or with `inner` (a virtual ancestor of a
 * criss-cross merge) keep the base lines, so the result never holds markers.
 */
export function lineMerge(texts: Texts, style: MarkerStyle, inner: boolean): LineMergeResult {
  const out: string[] = [];
  let clean = true;
  for (const block of lineBlocks(texts)) {
    if ('ok' in block) out.push(...block.ok);
    else if (inner) out.push(...block.base);
    else {
      clean = false;
      out.push(...markerBlock(style, block));
    }
  }
  return { text: out.join('\n'), clean };
}
