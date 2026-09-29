/**
 * Reference rule map (reference design §6 "Spectral integration map") for both engines.
 * Public rule ID → native codes. An empty list is a gap that a custom evaluator must fill.
 */
import type { Level } from '../../report/types.ts';

export interface MappedRule {
  id: string;
  title: string;
  level: Level;
  spectral: string[];
  redocly: string[];
}

export const RULE_MAP: MappedRule[] = [
  { id: 'OA-001', title: 'structure', level: 'E', spectral: ['oas3-schema'], redocly: ['struct'] },
  { id: 'OA-002', title: 'operation-id', level: 'E', spectral: ['operation-operationId', 'operation-operationId-unique'], redocly: ['operation-operationId', 'operation-operationId-unique'] },
  { id: 'OA-003', title: 'parameter-identity', level: 'E', spectral: ['operation-parameters'], redocly: ['operation-parameters-unique'] },
  { id: 'OA-004', title: 'path-binding', level: 'E', spectral: ['path-params'], redocly: ['path-parameters-defined'] },
  { id: 'OA-005', title: 'path-shape', level: 'E', spectral: ['path-not-include-query'], redocly: ['path-not-include-query'] },
  { id: 'OA-007', title: 'security-links', level: 'E', spectral: ['oas3-operation-security-defined'], redocly: ['security-defined'] },
  { id: 'OA-009', title: 'server-variables', level: 'E', spectral: ['oas3-server-variables'], redocly: ['no-undefined-server-variable', 'no-server-variables-empty-enum'] },
  { id: 'OA-011', title: 'descriptions', level: 'W', spectral: ['operation-description', 'info-description', 'oas3-parameter-description'], redocly: ['operation-description', 'parameter-description'] },
  { id: 'OA-012', title: 'success-response', level: 'W', spectral: ['operation-success-response'], redocly: ['operation-2xx-response'] },
  { id: 'OA-013', title: 'tags', level: 'W', spectral: ['operation-tag-defined'], redocly: ['operation-tag-defined'] },
  { id: 'SC-003', title: 'enum', level: 'E', spectral: ['typed-enum', 'duplicated-entry-in-enum'], redocly: ['no-enum-type-mismatch', 'no-duplicated-enum-values'] },
  { id: 'SC-005', title: 'array-items', level: 'E', spectral: ['array-items'], redocly: [] },
  { id: 'EX-003', title: 'example-shape', level: 'E', spectral: ['oas3-examples-value-or-externalValue'], redocly: ['no-example-value-and-externalValue'] },
  { id: 'EX-005', title: 'contextual-validity', level: 'E', spectral: ['oas3-valid-schema-example', 'oas3-valid-media-example'], redocly: ['no-invalid-schema-examples', 'no-invalid-media-type-examples', 'no-invalid-parameter-examples'] },
];

/** Native codes that mean "the engine tried to resolve a reference": an internal defect in the tree pipeline. */
export const RESOLVER_CODES = new Set(['invalid-ref', 'no-unresolved-refs']);

export function publicIdOf(engine: 'spectral' | 'redocly', code: string): MappedRule | undefined {
  return RULE_MAP.find((r) => r[engine].includes(code));
}

export function codesFor(engine: 'spectral' | 'redocly', ids?: string[]): string[] {
  return RULE_MAP.filter((r) => !ids || ids.includes(r.id)).flatMap((r) => r[engine]);
}
