/**
 * Redocly's `no-ambiguous-paths` without its quadratic scan. The library rule compares every path with every path seen
 * before it (`many-files`, 6,000 paths: 18 million comparisons, 16 s of a capture's gate). Two paths are ambiguous when
 * they have as many segments and as many template segments (`{…}`), and every position where neither is a template
 * holds the same literal. The first path seen before a path that is ambiguous with it is reported, with the library's
 * message and location, so the findings are the same.
 *
 * Here paths are grouped by segment count and template count; within a group by the positions of their templates (the
 * mask). For two masks, the positions outside both are compared through a key of their literals: one map lookup per
 * mask seen, not one comparison per path. A path without templates is never ambiguous (its partner would be the same
 * string, and path keys are unique).
 */
import type { Oas3Rule, UserContext } from '@redocly/openapi-core';

/** The library's template test (`/^{.+?}$/` per segment). */
const TEMPLATE = /^{.+?}$/;

interface Shape {
  readonly index: number;
  readonly path: string;
  readonly parts: readonly string[];
  /** Template positions */
  readonly templates: readonly number[];
}

/** The paths of one mask in a group, and their literal keys by the union of two masks. */
interface MaskEntry {
  readonly templates: readonly number[];
  readonly shapes: Shape[];
  /** Union mask → the positions outside it and, by literal key there, the first path */
  readonly keys: Map<string, { readonly outside: ReadonlySet<number>; readonly first: Map<string, Shape> }>;
}

/** A path that is ambiguous with an earlier one. */
export interface AmbiguousPath {
  readonly path: string;
  /** The first path before it that it is ambiguous with */
  readonly earlier: string;
}

function shapeOf(path: string, index: number): Shape {
  const parts = path.split('/');
  const templates = parts.flatMap((part, position) => (TEMPLATE.test(part) ? [position] : []));
  return { index, path, parts, templates };
}

/** The literals outside the given positions, joined (a segment holds no `/`, so the key is unambiguous). */
function literalKey(shape: Shape, outside: ReadonlySet<number>): string {
  return shape.parts.filter((_, position) => !outside.has(position)).join('/');
}

function remember(first: Map<string, Shape>, key: string, shape: Shape): void {
  if (!first.has(key)) first.set(key, shape);
}

/** The first path of `entry` that agrees with `shape` outside the templates of both. */
function firstIn(entry: MaskEntry, shape: Shape): Shape | undefined {
  const union = new Set([...shape.templates, ...entry.templates]);
  const unionKey = [...union].sort((a, b) => a - b).join(',');
  let known = entry.keys.get(unionKey);
  if (known === undefined) {
    known = { outside: union, first: new Map() };
    for (const seen of entry.shapes) remember(known.first, literalKey(seen, union), seen);
    entry.keys.set(unionKey, known);
  }
  return known.first.get(literalKey(shape, known.outside));
}

function add(entry: MaskEntry, shape: Shape): void {
  entry.shapes.push(shape);
  for (const known of entry.keys.values()) remember(known.first, literalKey(shape, known.outside), shape);
}

function earliest(shapes: readonly Shape[]): Shape | undefined {
  return shapes.reduce<Shape | undefined>(
    (best, item) => (best === undefined || item.index < best.index ? item : best),
    undefined,
  );
}

/** Every path that is ambiguous with a path before it (key order), with the first such path; in key order. */
export function ambiguousPaths(paths: readonly string[]): AmbiguousPath[] {
  const groups = new Map<string, Map<string, MaskEntry>>();
  const found: AmbiguousPath[] = [];
  for (const [index, path] of paths.entries()) {
    const shape = shapeOf(path, index);
    if (shape.templates.length === 0) continue;
    const groupKey = `${shape.parts.length}:${shape.templates.length}`;
    const group = groups.get(groupKey) ?? new Map<string, MaskEntry>();
    groups.set(groupKey, group);
    const earlier = earliest([...group.values()].flatMap((entry) => firstIn(entry, shape) ?? []));
    if (earlier !== undefined) found.push({ path, earlier: earlier.path });
    const mask = shape.templates.join(',');
    const entry = group.get(mask) ?? { templates: shape.templates, shapes: [], keys: new Map() };
    group.set(mask, entry);
    add(entry, shape);
  }
  return found;
}

/** A `Paths` visitor reporting each path a scan returns, with the library rule's message and location. */
function pathsRule(
  scan: (paths: readonly string[]) => readonly AmbiguousPath[],
  problem: { readonly message: (pair: AmbiguousPath) => string; readonly reference: string },
): Oas3Rule {
  return () => ({
    Paths(pathMap: object, context: UserContext) {
      for (const pair of scan(Object.keys(pathMap))) {
        // as the library's `location.child([path]).key()`: the path's key
        const { source, pointer } = context.location.child([pair.path]);
        context.report({
          message: problem.message(pair),
          location: { source, pointer, reportOnKey: true },
          reference: problem.reference,
        });
      }
    },
  });
}

/** Every path that equals an earlier one but for its template names, with the path it repeats (the library's rule). */
export function identicalPaths(paths: readonly string[]): AmbiguousPath[] {
  const seen = new Map<string, string>();
  const found: AmbiguousPath[] = [];
  for (const path of paths) {
    const id = path.replaceAll(/{.+?}/g, '{VARIABLE}');
    const earlier = seen.get(id);
    // the library tests the earlier path for truth: an empty path key is replaced, never reported
    if (earlier === undefined || earlier === '') seen.set(id, path);
    else found.push({ path, earlier });
  }
  return found;
}

/**
 * The rules as Redocly plugin rules, with the messages and locations of `no-ambiguous-paths` and
 * `no-identical-paths`. The only built-in rules with a `Paths` visitor that aspec enables are these two, which report on
 * the same path in this order (identical first); plugin rules run before the built-in ones, so both move into the
 * plugin, in that order, and problems keep their order.
 */
export const AMBIGUOUS_PATHS_RULE: Oas3Rule = pathsRule(ambiguousPaths, {
  message: ({ path, earlier }) =>
    `Paths should resolve unambiguously. Found two ambiguous paths: \`${earlier}\` and \`${path}\`.`,
  reference: 'https://redocly.com/docs/cli/rules/oas/no-ambiguous-paths',
});

export const IDENTICAL_PATHS_RULE: Oas3Rule = pathsRule(identicalPaths, {
  message: ({ path, earlier }) =>
    `The path already exists which differs only by path parameter name(s): \`${earlier}\` and \`${path}\`.`,
  reference: 'https://redocly.com/docs/cli/rules/oas/no-identical-paths',
});
