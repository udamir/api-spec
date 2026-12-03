/**
 * Gate modes and the gate hook (AD §11.4): every writing command checks its staged result before writing. The mode is
 * a typed parameter; the gates themselves are built by the modules that know the meaning (`compare` for `planned` and
 * `preserve`, the apply engine for `migration`, rebase for `resolution`).
 */
import type { Finding } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';
import type { StagedChange } from './overlay.ts';

/**
 * - `planned`: equal effective models after the listed, typed planned changes (`init`, name-creating fixes, `infer`);
 * - `preserve`: equal effective models (formatting and spelling fixes);
 * - `migration`: the tree equals the base with the migration applied; no existing endpoint changes in a breaking way;
 * - `resolution`: the resolved node equals the chosen value; every other node equals the automatic result.
 */
export type GateMode = 'planned' | 'preserve' | 'migration' | 'resolution';

export const GATE_MODES: readonly GateMode[] = ['planned', 'preserve', 'migration', 'resolution'];

export interface GateInput {
  readonly mode: GateMode;
  /** The tree before the transaction */
  readonly before: FileStore;
  /** The staged tree */
  readonly after: FileStore;
  readonly changes: readonly StagedChange[];
}

export type GateOutcome = { readonly ok: true } | { readonly ok: false; readonly findings: readonly Finding[] };

/** A gate implementation: checks the staged result; a refusal carries the findings that explain it. */
export type GateHook = (input: GateInput) => Promise<GateOutcome>;
