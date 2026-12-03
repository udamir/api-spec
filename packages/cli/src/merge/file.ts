/**
 * The per-file semantic three-way merge (AD §12.2): parse the three sides strictly; normalize each with the canonical
 * planner; merge by identity paths with linked pairs and derived content; serialize canonically, each open conflict
 * as standard git markers around the smallest canonical block. A side that does not parse or holds conflict markers
 * is handed back for the line merge (MG-009). The generated-file header is a fixed line, never merged: the result has
 * it exactly when the file kind is generated.
 */
import { order } from '../normalize/index.ts';
import { optional, zip, type Json } from '../util/index.ts';
import { parseYaml, serializeYaml, stringifyDocument, stripHeader } from '../yaml/index.ts';
import {
  NO_COMMENTS,
  commentedDocument,
  mayHaveComments,
  mergeComments,
  readComments,
  type CommentMap,
} from './comments.ts';
import { readCanonical } from './canonical.ts';
import { REBASE_NOTE } from './derived.ts';
import { createRun, decide, mergeNode, type Run } from './engine.ts';
import { detectKind } from './kind.ts';
import { NO_LINKS, findLinkedPairs, type LinkedIndex } from './linked.ts';
import { mergeVersion, slotModels, unslot } from './model.ts';
import { rootPlace, walkValue, type Triple } from './places.ts';
import { blockMap, type BlockMap } from './ranges.ts';
import { renderConflicts } from './render.ts';
import { createEquality, type Equality } from './similar.ts';
import { DEFAULT_MARKER_SIZE } from './text.ts';
import type { FallbackReason, FileKindInfo, MergeEvent, Policy, RenderedConflict, Side } from './types.ts';

export interface FileMergeInput {
  /** The common ancestor's text; empty or `undefined` when there is none (add/add) */
  readonly base: string | undefined;
  readonly current: string;
  readonly incoming: string;
  /** Repository path of the file (`%P`) */
  readonly path: string;
  readonly markerSize?: number;
  /** Inner merge of a criss-cross virtual ancestor: no markers, an unresolvable node keeps its base value */
  readonly inner?: boolean;
}

export type FileMergeResult =
  | {
      readonly status: 'merged';
      readonly text: string;
      readonly clean: boolean;
      readonly kind: FileKindInfo;
      readonly conflicts: readonly RenderedConflict[];
      readonly events: readonly MergeEvent[];
      /** The version key of a model file in the result (for display of identity paths) */
      readonly version?: string;
    }
  | { readonly status: 'fallback'; readonly reason: FallbackReason };

interface ParsedSide {
  readonly value: Json | undefined;
  readonly text: string;
}

type Sides = Readonly<Record<Side, ParsedSide>>;

/** A side's value: canonical texts (the usual case) are read linearly, anything else by the strict parser. */
function parseSide(text: string): ParsedSide | FallbackReason {
  const body = stripHeader(text);
  if (body.trim() === '') return { value: undefined, text: '' };
  const canonical = readCanonical(body);
  if (canonical !== undefined) return { value: canonical.value, text };
  const parsed = parseYaml(text);
  if (parsed.ok) return { value: parsed.value, text };
  return parsed.findings.some((finding) => finding.rule === 'IN-004') ? 'markers' : 'parse';
}

/** The three sides parsed, or why one of them cannot be merged semantically. */
function parseSides(input: FileMergeInput): Sides | FallbackReason {
  const base = parseSide(input.base ?? '');
  if (typeof base === 'string') return base;
  const current = parseSide(input.current);
  if (typeof current === 'string') return current;
  const incoming = parseSide(input.incoming);
  return typeof incoming === 'string' ? incoming : { base, current, incoming };
}

interface Prepared {
  readonly kind: FileKindInfo;
  readonly triple: Triple;
  readonly versions: Triple | undefined;
  readonly eq: Equality['eq'];
  readonly links: LinkedIndex;
  readonly comments: Readonly<Record<Side, CommentMap>>;
}

function commentsOf(side: { readonly value: Json | undefined; readonly text: string }, kind: FileKindInfo): CommentMap {
  if (side.value === undefined || !mayHaveComments(side.text)) return NO_COMMENTS;
  return readComments(side.text, side.value, kind.root);
}

function prepare(path: string, sides: Sides): Prepared {
  const kind = detectKind(path, [sides.current.value, sides.incoming.value, sides.base.value]);
  const normal = (value: Json | undefined): Json | undefined =>
    value === undefined ? undefined : order(value, kind.root);
  const slotted = slotModels(
    { base: normal(sides.base.value), current: normal(sides.current.value), incoming: normal(sides.incoming.value) },
    kind.root,
  );
  const { eq } = createEquality();
  const links =
    slotted.triple.base === undefined ? NO_LINKS : findLinkedPairs({ ...slotted.triple, root: kind.root, eq });
  const comments = {
    base: commentsOf(sides.base, kind),
    current: commentsOf(sides.current, kind),
    incoming: commentsOf(sides.incoming, kind),
  };
  return { kind, triple: slotted.triple, versions: slotted.versions, eq, links, comments };
}

interface Variant {
  readonly run: Run;
  readonly value: Json | undefined;
  readonly version: string | undefined;
  readonly text: string;
}

function presentPaths(value: Json | undefined, prepared: Prepared): Set<string> {
  if (value === undefined) return new Set();
  return new Set([...walkValue(value, prepared.kind.root)].map((visit) => visit.place.path));
}

function mergedComments(run: Run, prepared: Prepared, value: Json | undefined): CommentMap {
  const { base, current, incoming } = prepared.comments;
  if (base.size + current.size + incoming.size === 0) return NO_COMMENTS;
  return mergeComments({
    base,
    current,
    incoming,
    present: presentPaths(value, prepared),
    resolve: (clash) =>
      decide(run, {
        rule: 'MG-007',
        path: `${clash.path}#comment-${clash.slot}`,
        anchor: clash.path,
        values: clash.values,
        derived: false,
        detail: `comment-${clash.slot}`,
      }),
    merged: (path) => {
      run.events.push({ path, detail: 'comment-diff3' });
    },
  });
}

function serialize(value: Json | undefined, kind: FileKindInfo, comments: CommentMap): string {
  if (value === undefined) return '';
  if (comments.size === 0) return serializeYaml(value, { header: kind.generated });
  return stringifyDocument(commentedDocument(value, kind.root, comments), kind.generated);
}

function variant(prepared: Prepared, policy: Policy): Variant {
  const { kind, triple, versions, eq, links } = prepared;
  const run = createRun({ policy, root: kind.root, eq, whole: triple, links });
  const merged = mergeNode(run, rootPlace(kind.root), triple);
  const version = versions === undefined ? undefined : mergeVersion(run, versions);
  const comments = mergedComments(run, prepared, merged);
  const unslotted = unslot(merged, version);
  const value = unslotted === undefined ? undefined : order(unslotted, kind.root);
  return { run, value, version, text: serialize(value, kind, comments) };
}

function withMarkers(
  prepared: Prepared,
  main: Variant,
  markerSize: number,
): { text: string; conflicts: RenderedConflict[] } {
  const { root, generated } = prepared.kind;
  const map = (side: Variant): BlockMap => blockMap(side.text, side.value ?? null, root, generated);
  const conflicts = main.run.conflicts;
  const rendered = renderConflicts({
    current: map(main),
    base: map(variant(prepared, 'base')),
    incoming: map(variant(prepared, 'incoming')),
    anchors: conflicts.map((conflict) => ({ anchor: conflict.anchor, derived: conflict.derived })),
    markerSize,
    note: REBASE_NOTE,
  });
  return {
    text: rendered.text,
    conflicts: zip(conflicts, rendered.spans).map(([conflict, lines]) => ({ ...conflict, lines })),
  };
}

/** Merges three versions of one file. */
export function mergeFile(input: FileMergeInput): FileMergeResult {
  const sides = parseSides(input);
  if (typeof sides === 'string') return { status: 'fallback', reason: sides };
  const prepared = prepare(input.path, sides);
  const main = variant(prepared, input.inner === true ? 'inner' : 'current');
  const clean = input.inner === true || main.run.conflicts.length === 0;
  const result = clean
    ? { text: main.text, conflicts: [] }
    : withMarkers(prepared, main, input.markerSize ?? DEFAULT_MARKER_SIZE);
  return {
    status: 'merged',
    text: result.text,
    clean,
    kind: prepared.kind,
    conflicts: result.conflicts,
    events: main.run.events,
    ...optional('version', main.version),
  };
}
