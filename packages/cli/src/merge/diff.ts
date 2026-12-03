/**
 * Two-way diff by identity paths (AD §12.2 step 3): the smallest changed nodes from one version of a file to another,
 * with array elements matched by identity and removed/added elements paired by similarity. The linked-pair check reads
 * it; it uses the same places, shapes and identities as the three-way merge.
 */
import { isSchemaContext, type Context, type RootKind } from '../oas/index.ts';
import { getProp, optional, type Json } from '../util/index.ts';
import {
  childPlace,
  commonShape,
  elementIds,
  elementPlace,
  itemsOf,
  memberSegment,
  membersOf,
  rootPlace,
  type Place,
  type Shape,
} from './places.ts';
import { renameToBase } from './identity.ts';
import type { Equality } from './similar.ts';

/** One changed node. */
export interface Change {
  /** Identity segments from the root */
  readonly segments: readonly string[];
  readonly action: 'add' | 'remove' | 'replace' | 'reorder';
  readonly before?: Json;
  readonly after?: Json;
  /** Numbers of segments of the ancestors that are Schema Objects (0 is the root), shallowest first */
  readonly schemas: readonly number[];
}

interface State {
  readonly eq: Equality['eq'];
  readonly out: Change[];
}

interface Walk {
  readonly place: Place;
  readonly segments: readonly string[];
  readonly schemas: readonly number[];
}

type Differ = (state: State, walk: Walk, context: Context, pair: { before: Json; after: Json }) => void;

function record(state: State, walk: Walk, change: Pick<Change, 'action' | 'before' | 'after'>): void {
  state.out.push({ ...change, segments: walk.segments, schemas: walk.schemas });
}

function into(walk: Walk, place: Place, segment: string): Walk {
  return { place, segments: [...walk.segments, segment], schemas: walk.schemas };
}

function diffNode(state: State, walk: Walk, before: Json | undefined, after: Json | undefined): void {
  if (state.eq(before, after)) return;
  if (before === undefined || after === undefined) {
    const action = before === undefined ? 'add' : 'remove';
    return record(state, walk, { action, ...optional('before', before), ...optional('after', after) });
  }
  const typed = commonShape(walk.place, { base: before, current: after, incoming: undefined });
  if (typed === undefined) return record(state, walk, { action: 'replace', before, after });
  const schema = isSchemaContext(typed.context) && typed.shape === 'map';
  const inside = schema ? { ...walk, schemas: [...walk.schemas, walk.segments.length] } : walk;
  DIFFERS[typed.shape](state, inside, typed.context, { before, after });
}

const replaced: Differ = (state, walk, _context, { before, after }) => {
  record(state, walk, { action: 'replace', before, after });
};

const diffMap: Differ = (state, walk, context, { before, after }) => {
  const left = membersOf(before);
  const right = membersOf(after);
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    const segment = memberSegment(walk.place, key);
    diffNode(
      state,
      into(walk, childPlace(walk.place, context, segment), segment),
      getProp(left, key),
      getProp(right, key),
    );
  }
};

/** The ids two lists share, in the first list's order. */
function kept(ids: readonly string[], other: ReadonlySet<string>): string {
  return JSON.stringify(ids.filter((id) => other.has(id)));
}

const diffArray: Differ = (state, walk, context, { before, after }) => {
  const left = itemsOf(before);
  const right = itemsOf(after);
  const leftIds = elementIds(context, walk.place.key, left);
  const rightIds = renameToBase({ context, key: walk.place.key, base: left, side: right }).ids;
  const leftById = new Map(leftIds.map((id, index) => [id, left[index]]));
  const rightById = new Map(rightIds.map((id, index) => [id, right[index]]));
  for (const id of new Set([...leftIds, ...rightIds])) {
    diffNode(state, into(walk, elementPlace(walk.place, context, id), id), leftById.get(id), rightById.get(id));
  }
  if (kept(leftIds, new Set(rightIds)) !== kept(rightIds, new Set(leftIds)))
    record(state, walk, { action: 'reorder', before, after });
};

const DIFFERS: Readonly<Record<Shape, Differ>> = {
  map: diffMap,
  ordered: diffMap,
  loose: diffMap,
  keyed: diffArray,
  sequence: diffArray,
  set: diffArray,
  append: replaced,
  text: replaced,
  scalar: replaced,
  opaque: replaced,
};

/** The changes from `before` to `after` of a file of `root` kind (values in canonical order). */
export function diffValues(input: {
  readonly before: Json | undefined;
  readonly after: Json | undefined;
  readonly root: RootKind;
  readonly eq: Equality['eq'];
}): Change[] {
  const state: State = { eq: input.eq, out: [] };
  diffNode(state, { place: rootPlace(input.root), segments: [], schemas: [] }, input.before, input.after);
  return state.out;
}
