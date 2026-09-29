/**
 * Gate modes (DD §6.12.3). The gate itself is Track A2's `runGate` (src/compare/gates.ts), loaded dynamically so the
 * transaction works (without the gate outcome) while compare is not available.
 */
import type { GateInput, GateMode, GateResult, PlannedChange } from '../compare/types.ts';

/** Planned-change types each mode accepts; a plan with any other type is refused before staging. */
export const ALLOWED_PLANNED: Record<GateMode | 'none', Set<PlannedChange['type']> | 'any'> = {
  preserve: new Set(['relocation', 'ordering']),
  planned: new Set(['relocation', 'ordering', 'rename', 'copy', 'promotion', 'extraction', 'generated-operation-id', 'placement-migration', 'upgrade']),
  additive: new Set(['new-operation', 'copy', 'relocation', 'ordering']),
  resolution: 'any',
  sync: 'any',
  none: 'any',
};

export function refusedTypes(mode: GateMode | 'none', planned: PlannedChange[]): string[] {
  const allowed = ALLOWED_PLANNED[mode];
  if (allowed === 'any') return [];
  return [...new Set(planned.map((p) => p.type).filter((t) => !allowed.has(t)))].sort();
}

type RunGate = (input: GateInput) => GateResult | Promise<GateResult>;
let cached: RunGate | null | undefined;

/** `runGate` from src/compare/gates.ts, or null when that module is not available yet. */
export async function loadGate(): Promise<RunGate | null> {
  if (cached !== undefined) return cached;
  try {
    const spec = '../compare/gates.ts';
    const m = (await import(spec)) as { runGate?: RunGate };
    cached = typeof m.runGate === 'function' ? m.runGate : null;
  } catch {
    cached = null;
  }
  return cached;
}
