// Notes about the configuration on stderr: compat notes (the rules a `--compat` mode could not change, C1) are
// collected into one line per mode, as the loader does for rules without an implementation.

import type { Linter } from '@api-spec/lint';
import { defaultRulesetNotes, type CompatMode } from '@api-spec/lint/internal';
import type { CliIO } from './io.ts';

const KEPT = /^"([^"]+)" has no (\w+) implementation and keeps its own profile$/;

const LISTED = 5;

const keptLine = (mode: string, rules: readonly string[]): string => {
  const more = rules.length > LISTED ? ` and ${String(rules.length - LISTED)} more` : '';
  const [count, keep] =
    rules.length === 1 ? ['1 rule has', 'keeps its'] : [`${String(rules.length)} rules have`, 'keep their'];
  return `--compat ${mode}: ${count} no ${mode} implementation and ${keep} own profile (${rules.slice(0, LISTED).join(', ')}${more})`;
};

/** The notes without repeats, the compat notes of one mode as one line at the place of the first. */
export const condenseNotes = (notes: readonly string[]): string[] => {
  const out: (string | { readonly mode: string; readonly rules: Set<string> })[] = [];
  const kept = new Map<string, Set<string>>();
  for (const note of new Set(notes)) {
    const match = KEPT.exec(note);
    if (match === null) {
      out.push(note);
      continue;
    }
    const [, rule = '', mode = ''] = match;
    const rules = kept.get(mode) ?? new Set<string>();
    if (!kept.has(mode)) {
      kept.set(mode, rules);
      out.push({ mode, rules });
    }
    rules.add(rule);
  }
  return out.map((item) => (typeof item === 'string' ? item : keptLine(item.mode, [...item.rules])));
};

/** Writes notes as `Note: …` lines, unless `quiet`. */
export const writeNotes = async (notes: readonly string[], io: CliIO, quiet: boolean): Promise<void> => {
  if (quiet) return;
  for (const note of condenseNotes(notes)) await io.stderr(`Note: ${note}\n`);
};

/** The compat notes of the built-in rulesets a run without configuration used (D-42). */
export const noteDefaultCompat = async (linter: Linter, compat: CompatMode, io: CliIO, quiet: boolean): Promise<void> =>
  writeNotes(await defaultRulesetNotes(compat, linter.rules()), io, quiet);
