/** LintEngine adapter contract (DD §6.10.3, M-35). */
export interface EngineFinding {
  code: string;
  /** JSON path into the assembled document */
  path: (string | number)[];
  message: string;
  severity: number;
}

export interface EngineRuleSelection {
  /** native engine codes to run */
  codes: string[];
}

export interface EngineRun {
  engine: 'spectral' | 'redocly';
  version: string;
  findings: EngineFinding[];
  /** external references the engine tried to resolve (always an internal defect) */
  refused: string[];
  ms: number;
}

export interface LintEngine {
  readonly name: 'spectral' | 'redocly';
  readonly version: string;
  run(doc: { text: string; value: unknown; uri: string }, selection: EngineRuleSelection): Promise<EngineRun>;
}
