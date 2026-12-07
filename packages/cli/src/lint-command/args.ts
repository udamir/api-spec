// Command-line parsing as Spectral CLI's yargs configuration does it: long options with `=` or a separate value,
// `--no-<flag>`, camel-case names (`--ignoreUnknownFormat`), dotted outputs (`--output.json file`), short aliases and
// clusters of them (`-Dq`), strict options (unknown ones are errors) and choices.

import { itemAt } from '@api-spec/lint/internal';
import type { OptionSpec } from './options.ts';

export type Value = string | boolean | readonly string[];

export interface ParsedArgs {
  readonly positionals: readonly string[];
  /** Values by option name. */
  readonly values: ReadonlyMap<string, Value>;
  /** `--output.<format> <file>` members. */
  readonly outputs: Readonly<Record<string, string>>;
  /** Options no spec names, as written (without dashes). */
  readonly unknown: readonly string[];
}

interface State {
  readonly specs: readonly OptionSpec[];
  readonly tokens: readonly string[];
  index: number;
  readonly positionals: string[];
  readonly values: Map<string, Value>;
  readonly outputs: Record<string, string>;
  readonly unknown: string[];
}

/** `ignoreUnknownFormat` → `ignore-unknown-format`. */
const kebab = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const findSpec = (state: State, name: string): OptionSpec | undefined =>
  state.specs.find((spec) => spec.name === name || spec.alias === name);

const nextValue = (state: State): string | undefined => {
  const next = state.tokens[state.index + 1];
  if (next === undefined || (next.startsWith('-') && next !== '-')) return undefined;
  state.index++;
  return next;
};

const BOOLEAN_WORDS = new Set(['true', 'false']);

const booleanValue = (state: State, inline: string | undefined): boolean => {
  if (inline !== undefined) return inline !== 'false';
  const next = state.tokens[state.index + 1];
  if (next === undefined || !BOOLEAN_WORDS.has(next)) return true;
  state.index++;
  return next === 'true';
};

const assign = (state: State, spec: OptionSpec, value: string): void => {
  if (spec.type !== 'array') {
    state.values.set(spec.name, value);
    return;
  }
  const previous = state.values.get(spec.name);
  state.values.set(spec.name, [...(typeof previous === 'object' ? previous : []), value]);
};

/** Sets an option from its spec; `inline` is the text after `=`, `takesNext` whether the next token may be its value. */
const setOption = (state: State, spec: OptionSpec, inline: string | undefined, takesNext: boolean): void => {
  if (spec.type === 'boolean') {
    state.values.set(spec.name, takesNext ? booleanValue(state, inline) : inline !== 'false');
    return;
  }
  assign(state, spec, inline ?? (takesNext ? nextValue(state) : undefined) ?? '');
};

const setNegated = (state: State, name: string): boolean => {
  const spec = name.startsWith('no-') ? findSpec(state, name.slice(3)) : undefined;
  if (spec?.type !== 'boolean') return false;
  state.values.set(spec.name, false);
  return true;
};

const longOption = (state: State, body: string): void => {
  const equals = body.indexOf('=');
  const written = equals === -1 ? body : body.slice(0, equals);
  const inline = equals === -1 ? undefined : body.slice(equals + 1);
  const name = kebab(written);
  if (name.startsWith('output.')) {
    state.outputs[name.slice('output.'.length)] = inline ?? nextValue(state) ?? '';
    return;
  }
  const spec = findSpec(state, name);
  if (spec !== undefined) setOption(state, spec, inline, true);
  else if (inline !== undefined || !setNegated(state, name)) state.unknown.push(written);
};

/** A cluster of short options (`-Dq`, `-rip`): every letter but the last is a flag unless a value is attached. */
const shortOptions = (state: State, letters: string): void => {
  for (let i = 0; i < letters.length; i++) {
    const letter = letters.charAt(i);
    const rest = letters.slice(i + 1);
    const spec = state.specs.find((candidate) => candidate.alias === letter);
    const attached = /^\W/.test(rest) ? rest.replace(/^=/, '') : undefined;
    if (spec === undefined) state.unknown.push(letter);
    else setOption(state, spec, attached, rest === '');
    if (attached !== undefined) return;
  }
};

const NUMBER = /^-\d+(\.\d*)?$/;

const step = (state: State, token: string): void => {
  if (token.startsWith('--')) longOption(state, token.replace(/^-+/, ''));
  else if (token.length > 1 && token.startsWith('-') && !NUMBER.test(token)) shortOptions(state, token.slice(1));
  else state.positionals.push(token);
};

/** Parses the arguments against the option specs; everything after `--` is positional. */
export const parseArgs = (tokens: readonly string[], specs: readonly OptionSpec[]): ParsedArgs => {
  const state: State = { specs, tokens, index: 0, positionals: [], values: new Map(), outputs: {}, unknown: [] };
  for (; state.index < tokens.length; state.index++) {
    const token = itemAt(tokens, state.index);
    if (token === '--') {
      state.positionals.push(...tokens.slice(state.index + 1));
      break;
    }
    step(state, token);
  }
  return state;
};

/** The choices an option's value is not one of, as yargs reports them. */
export const invalidChoices = (args: ParsedArgs, specs: readonly OptionSpec[]): string[] =>
  specs.flatMap((spec) => {
    const value = args.values.get(spec.name);
    const given = typeof value === 'string' ? [value] : typeof value === 'object' ? value : [];
    const choices = spec.choices;
    if (choices === undefined) return [];
    return given
      .filter((item) => !choices.includes(item))
      .map(
        (item) =>
          `Argument: ${spec.name}, Given: "${item}", Choices: ${choices.map((choice) => `"${choice}"`).join(', ')}`,
      );
  });

/** The values of a repeatable option; undefined when it is not given. */
export const list = (values: ReadonlyMap<string, Value>, name: string): readonly string[] | undefined => {
  const value = values.get(name);
  return Array.isArray(value) ? value : undefined;
};
