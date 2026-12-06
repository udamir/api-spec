/**
 * The canonical serializer (AD §5.7): `@aspec/yaml`'s `stringify` with pinned options. UTF-8, LF, 2-space indentation,
 * sequences indented under their key, no line wrapping, one final newline, no blank lines, no document markers.
 *
 * Style rule (one stable rule, the writer's): every non-empty collection is block style; empty collections are `{}`
 * and `[]`. Strings are plain when every YAML 1.1 and 1.2 reader reads them back as the same string, else
 * single-quoted (`'400'`, `'yes'`, `'2026-01-01'`, `'e123'`); double-quoted on one row when they need escapes
 * (controls, NBSP, line separators, BOM, CR) or when a multi-line string cannot be a block literal (a line with
 * trailing blanks). Other multi-line strings are block literals (`|`, `|-`, `|+`, with an indentation indicator when
 * the first line starts with a space). An object met twice is written twice, never as an anchor and alias.
 * The serializer writes keys in the order of the value: ordering is the planner's job (`normalize`).
 */
import { stringify, type StringifyOptions, type YamlComment as PlacedComment } from '@aspec/yaml';
import type { Json } from '../util/index.ts';
import { withHeader } from './header.ts';

export type { PlacedComment };

/** The writer and its version: the canonical bytes are qualified against exactly this version. */
export const SERIALIZER_ID = '@aspec/yaml@1.0.0-rc.1';

/** The writer's styles for every file aspec writes (the rest are the writer's defaults). */
export const SERIALIZER_OPTIONS = { quote: 'single' } as const satisfies StringifyOptions;

export interface SerializeOptions {
  /** Prepend the generated-file header (AD §4.4) */
  readonly header?: boolean;
  /** Comments to write at their nodes (by data path), as `@aspec/yaml`'s `parseDocument` reads them */
  readonly comments?: readonly PlacedComment[];
}

/** Canonical YAML text of a JSON value, keys in the value's order. */
export function serializeYaml(value: Json, options: SerializeOptions = {}): string {
  const comments = options.comments;
  const body = stringify(value, comments === undefined ? SERIALIZER_OPTIONS : { ...SERIALIZER_OPTIONS, comments });
  return options.header === true ? withHeader(body) : body;
}
