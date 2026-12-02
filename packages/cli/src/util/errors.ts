/**
 * The one error type that crosses module boundaries. It carries the exit condition (AD §16.7) and a finding seed
 * (rule, template, typed values) that the report layer turns into a finding. Anything else thrown is an internal failure.
 */
import type { Json } from './guards.ts';

/** Conditions that select an exit code (AD §16.7). */
export type ExitCondition =
  | 'cancelled'
  | 'internal'
  | 'config'
  | 'missing'
  | 'incomplete'
  | 'conflicts'
  | 'findings'
  | 'normalization'
  | 'success';

/** Exit code of each condition (AD §16.7). */
export const EXIT_CODES: Readonly<Record<ExitCondition, number>> = {
  cancelled: 130,
  internal: 4,
  config: 2,
  missing: 3,
  incomplete: 6,
  conflicts: 7,
  findings: 1,
  normalization: 5,
  success: 0,
};

/** Template variable values: numbers, or CLI-authored words. Never API content. */
export type TemplateVars = Readonly<Record<string, string | number>>;

/** What an error knows about the finding it stands for. API content goes only in `file`, `pointer`, `actual`, `expected`. */
export interface FindingSeed {
  readonly rule: string;
  readonly template: string;
  readonly vars?: TemplateVars;
  readonly file?: string;
  readonly pointer?: string;
  readonly actual?: Json;
  readonly expected?: Json;
  readonly command?: string;
}

export class AspecError extends Error {
  readonly condition: ExitCondition;
  readonly seed: FindingSeed;

  constructor(condition: ExitCondition, seed: FindingSeed, options?: { readonly cause?: unknown }) {
    super(`${seed.rule} ${seed.template}`, options);
    this.name = 'AspecError';
    this.condition = condition;
    this.seed = seed;
  }

  get exitCode(): number {
    return EXIT_CODES[this.condition];
  }
}

export function isAspecError(error: unknown): error is AspecError {
  return error instanceof AspecError;
}
