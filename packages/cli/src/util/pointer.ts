/** JSON Pointer (RFC 6901) helpers. Pointers in aspec never carry the `#` of a URI fragment. */
import { getProp, isJsonArray, isJsonObject, type Json } from './guards.ts';

export type PointerSegment = string | number;

// Most segments hold neither `~` nor `/`: they are returned as they are (pointers are built for every node of large
// documents, and the replacements dominated building and reading them).
export function escapeSegment(segment: PointerSegment): string {
  const text = String(segment);
  return text.includes('~') || text.includes('/') ? text.replaceAll('~', '~0').replaceAll('/', '~1') : text;
}

export function unescapeSegment(segment: string): string {
  return segment.includes('~') ? segment.replaceAll('~1', '/').replaceAll('~0', '~') : segment;
}

/** The pointer of a segment list; `[]` is the root pointer `""`. */
export function formatPointer(segments: readonly PointerSegment[]): string {
  return segments.map((segment) => `/${escapeSegment(segment)}`).join('');
}

/** Pointer of a child node. */
export function childPointer(parent: string, segment: PointerSegment): string {
  return `${parent}/${escapeSegment(segment)}`;
}

/** Segments of a pointer, or `undefined` when the text is not a pointer (non-empty and not starting with `/`, or a bad `~` escape). */
export function parsePointer(pointer: string): readonly string[] | undefined {
  if (pointer === '') return [];
  if (!isPointer(pointer)) return undefined;
  return pointer.slice(1).split('/').map(unescapeSegment);
}

/** Whether the text is a pointer (`parsePointer` would give its segments), without splitting it. */
export function isPointer(pointer: string): boolean {
  return pointer === '' || (pointer.startsWith('/') && !/~(?![01])/.test(pointer));
}

/** The node at a pointer, or `undefined`. Array segments must be canonical indices (`0`, `12`, never `01` or `-`). */
export function getAtPointer(value: Json, pointer: string): Json | undefined {
  const segments = parsePointer(pointer);
  if (segments === undefined) return undefined;
  let current: Json | undefined = value;
  for (const segment of segments) current = current === undefined ? undefined : childOf(current, segment);
  return current;
}

function childOf(node: Json, segment: string): Json | undefined {
  if (isJsonObject(node)) return getProp(node, segment);
  if (isJsonArray(node) && /^(0|[1-9]\d*)$/.test(segment)) return node[Number(segment)];
  return undefined;
}
