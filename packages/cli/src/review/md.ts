/**
 * Markdown building blocks of the review reports (AD §16.6): every API or repository value goes in a code span (with
 * the untrusted-content escaping of `report`), CLI text is fixed wording, lines stay short, long lists are capped.
 */
import { mdInlineCode } from '../report/index.ts';
import type { Json } from '../util/index.ts';
import { classLabel, inlineValues } from './text.ts';
import type { ApiChange, Part } from './types.ts';

/** Items shown in one inline list before "and N more". */
export const LIST_LIMIT = 20;
/** Change lines shown per item before "N more". */
export const LINE_LIMIT = 50;
const VALUE_LIMIT = 80;

/** An API value as a code span. */
export function code(value: Json): string {
  return mdInlineCode(value);
}

/** A value in a table cell: a code span whose pipes cannot end the cell. */
export function cell(value: Json): string {
  return code(value).replaceAll('|', '\\|');
}

/** A short code span of any value (long values are cut). */
export function valueMd(value: Json): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return code(text.length > VALUE_LIMIT ? `${text.slice(0, VALUE_LIMIT - 3)}...` : text);
}

/** `a`, `b`, and 3 more */
export function listMd(values: readonly string[], limit = LIST_LIMIT): string {
  const shown = values.slice(0, limit).map((value) => code(value));
  const more = values.length - shown.length;
  return more > 0 ? `${shown.join(', ')}, and ${more} more` : shown.join(', ');
}

/** Caps a list of lines with a closing "N more" line. */
export function capped(lines: readonly string[], what: string, limit = LINE_LIMIT): string[] {
  if (lines.length <= limit) return [...lines];
  return [...lines.slice(0, limit), `- ${lines.length - limit} more ${what} (see the JSON report)`];
}

/** A class word; breaking is bold. */
export function classMd(value: Parameters<typeof classLabel>[0]): string {
  const label = classLabel(value);
  return value === 'breaking' ? `**${label}**` : label;
}

export function partMd(part: Part): string {
  return [part.word, part.value === undefined ? undefined : code(part.value)]
    .filter((item) => item !== undefined)
    .join(' ');
}

/** One API change: `response 200 → items[] → status: enum value archived added (breaking)` with code spans. */
export function changeMd(change: ApiChange): string {
  const values = inlineValues(change);
  const shown = values === undefined ? '' : ` from ${code(values.before)} to ${code(values.after)}`;
  const what = change.subject === undefined ? '' : `${partMd(change.subject)} `;
  return `${change.place.map(partMd).join(' → ')}: ${what}${change.verb}${shown} (${classMd(change.class)})`;
}

/**
 * The change lines worth showing under an endpoint whose heading already says what happened to it: an added or removed
 * endpoint's whole-endpoint line and a deprecated endpoint's `deprecated` flag are left out.
 */
export function shownChanges(status: string, changes: readonly ApiChange[]): readonly ApiChange[] {
  if (status === 'added' || status === 'removed') return changes.filter((change) => change.pointer !== '');
  if (status === 'deprecated') return changes.filter((change) => change.pointer !== '/deprecated');
  return changes;
}

/** A side of the diff: `rev` (`abc1234`). */
export function shortCommit(commit: string | undefined): string {
  return commit === undefined ? '' : ` (${code(commit.slice(0, 12))})`;
}
