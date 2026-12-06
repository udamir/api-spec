/**
 * Comments in the merge (AD §12.2 step 4; MCD §3 principle 6: comments survive). A comment belongs to the node it
 * precedes (`before`), to the key's line (`key`) or follows the node (`after`), keyed by the node's identity path; the
 * document's leading and trailing comments belong to the root (`''`). Each slot merges like a text field: one side
 * changed it → taken; both → line diff3 (MG-011), overlapping → MG-007. A comment of a removed node goes with the
 * node. The generated-file header is not a comment here: it is a fixed line (AD §4.4).
 */
import { parseDocument, type Path } from '@aspec/yaml';
import { ROOT_CONTEXTS, type RootKind } from '../oas/index.ts';
import { getProp, isJsonArray, isJsonObject, optional, zip, type Json } from '../util/index.ts';
import { stripHeader, type PlacedComment } from '../yaml/index.ts';
import {
  ancestorPaths,
  childKeys,
  childPlace,
  childVisits,
  contextOf,
  memberSegment,
  rootPlace,
  type Visit,
} from './places.ts';
import { mergeText } from './text.ts';

export type CommentSlot = 'before' | 'key' | 'after';
export const COMMENT_SLOTS: readonly CommentSlot[] = ['before', 'key', 'after'];
export type NodeComments = Readonly<Partial<Record<CommentSlot, string>>>;
export type CommentMap = ReadonlyMap<string, NodeComments>;

export const NO_COMMENTS: CommentMap = new Map();

/** `#` at a line start or after a blank: a comment, unless inside quoted text (false positives only cost time). */
const COMMENT = /(?:^|[ \t])#/m;

/** Whether a text may hold comments besides the generated-file header. */
export function mayHaveComments(text: string): boolean {
  return COMMENT.test(stripHeader(text));
}

function join(...texts: readonly (string | undefined)[]): string | undefined {
  const present = texts.filter((text) => text !== undefined && text !== '');
  return present.length === 0 ? undefined : present.join('\n');
}

type Collected = Map<string, Partial<Record<CommentSlot, string>>>;

function add(out: Collected, path: string, slot: CommentSlot, text: string | undefined): void {
  const slots = out.get(path) ?? {};
  const merged = join(slots[slot], text);
  if (merged !== undefined) out.set(path, { ...slots, [slot]: merged });
}

/** The root visit of a value of a file kind. */
function rootVisit(value: Json, root: RootKind): Visit {
  return { place: rootPlace(root), context: ROOT_CONTEXTS[root], value };
}

/** Finds the visit (identity path) of a node by its data path; an array's children are computed once. */
class Visits {
  readonly #root: Visit;
  readonly #elements = new Map<string, readonly Visit[]>();

  constructor(root: Visit) {
    this.#root = root;
  }

  at(path: Path): Visit | undefined {
    let visit: Visit | undefined = this.#root;
    for (const segment of path) {
      /* v8 ignore next -- every comment's path is a node of the value the strict parse of the same text gave */
      if (visit === undefined) return undefined;
      visit = this.#child(visit, segment);
    }
    return visit;
  }

  #child(visit: Visit, segment: string | number): Visit | undefined {
    const { place, context, value } = visit;
    if (isJsonArray(value)) return this.#elementsOf(visit)[Number(segment)];
    const key = String(segment);
    /* v8 ignore next -- as above: a member's path names an own key of an object */
    const item = isJsonObject(value) ? (getProp(value, key) ?? null) : null;
    const child = childPlace(place, context, memberSegment(place, key));
    return { place: child, context: contextOf(child, item), value: item };
  }

  #elementsOf(visit: Visit): readonly Visit[] {
    const known = this.#elements.get(visit.place.path) ?? childVisits(visit);
    this.#elements.set(visit.place.path, known);
    return known;
  }
}

/**
 * The comments of a file text whose strict parse gave `value`, by identity path: `@aspec/yaml`'s `parseDocument`
 * places each comment before a node, on its key's line or after it (by data path), as the merge's slots are.
 */
export function readComments(text: string, value: Json, root: RootKind): CommentMap {
  // the strict parse already refused repeated keys
  const notes = parseDocument(stripHeader(text), { comments: true, duplicateKeys: 'last' }).comments;
  const visits = new Visits(rootVisit(value, root));
  const out: Collected = new Map();
  for (const note of notes) {
    const visit = visits.at(note.path);
    /* v8 ignore next -- as above */
    if (visit !== undefined) add(out, visit.place.path, note.placement, note.text);
  }
  return out;
}

/** Identity paths of the commented nodes and of their ancestors: the only nodes the writer's walk enters. */
function commentedPaths(comments: CommentMap): Set<string> {
  const paths = new Set<string>();
  for (const path of comments.keys()) {
    paths.add(path);
    for (const ancestor of ancestorPaths(path)) paths.add(ancestor);
  }
  return paths;
}

/** One node on the way to commented nodes: its visit and its data path. */
interface Located {
  readonly visit: Visit;
  readonly path: readonly (string | number)[];
}

/** The children of a node with their data paths (members by key, elements by index). */
function locatedChildren(at: Located): Located[] {
  return zip(childVisits(at.visit), childKeys(at.visit.value)).map(([visit, key]) => ({
    visit,
    path: [...at.path, key],
  }));
}

/**
 * The comments of a merged value for the writer (by data path, slot as placement). Only the commented nodes and their
 * ancestors are visited.
 */
export function placedComments(value: Json, root: RootKind, comments: CommentMap): PlacedComment[] {
  const wanted = commentedPaths(comments);
  const out: PlacedComment[] = [];
  const stack: Located[] = [{ visit: rootVisit(value, root), path: [] }];
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    const slots = comments.get(at.visit.place.path) ?? {};
    for (const slot of COMMENT_SLOTS) {
      const text = slots[slot];
      if (text !== undefined) out.push({ path: at.path, placement: slot, text });
    }
    stack.push(...locatedChildren(at).filter((child) => wanted.has(child.visit.place.path)));
  }
  return out;
}

/** A comment slot both sides changed with overlapping lines. */
export interface CommentClash {
  readonly path: string;
  readonly slot: CommentSlot;
  readonly values: { readonly base?: string; readonly current?: string; readonly incoming?: string };
}

export interface CommentMergeInput {
  readonly base: CommentMap;
  readonly current: CommentMap;
  readonly incoming: CommentMap;
  /** Identity paths of the merged value: comments of other nodes are dropped with their nodes */
  readonly present: ReadonlySet<string>;
  /** Records an overlap (MG-007) and says which side's comment the variant takes */
  readonly resolve: (clash: CommentClash) => 'base' | 'current' | 'incoming';
  /** Records a clean line merge of both sides' edits (MG-011) */
  readonly merged: (path: string) => void;
}

function slotText(comments: CommentMap, path: string, slot: CommentSlot): string | undefined {
  return comments.get(path)?.[slot];
}

function lineMerged(input: CommentMergeInput, path: string, values: CommentClash['values']): string | undefined {
  const { base = '', current = '', incoming = '' } = values;
  const text = mergeText(base, current, incoming);
  if (text !== undefined) input.merged(path);
  return text;
}

function mergeSlot(input: CommentMergeInput, path: string, slot: CommentSlot): string | undefined {
  const values = {
    ...optional('base', slotText(input.base, path, slot)),
    ...optional('current', slotText(input.current, path, slot)),
    ...optional('incoming', slotText(input.incoming, path, slot)),
  };
  const { base, current, incoming } = values;
  if (current === incoming || incoming === base) return current;
  if (current === base) return incoming;
  return lineMerged(input, path, values) ?? values[input.resolve({ path, slot, values })];
}

/** The merged comments of the nodes present in the merged value. */
export function mergeComments(input: CommentMergeInput): CommentMap {
  const out: Collected = new Map();
  const paths = new Set([...input.current.keys(), ...input.incoming.keys(), ...input.base.keys()]);
  for (const path of paths) {
    if (!input.present.has(path)) continue;
    for (const slot of COMMENT_SLOTS) add(out, path, slot, mergeSlot(input, path, slot));
  }
  return out;
}
