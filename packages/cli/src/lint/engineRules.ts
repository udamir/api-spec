/**
 * The lint engine's rules: native rules of `@api-spec/lint` for OpenAPI 3.1, each reported under an aspec id. Left out
 * on purpose: the license and example-server rules (contract policy, not structure), `component-used` (RV-008 and
 * public models), `ref-no-siblings` (siblings are projections), the example rules (EX-005 validates examples with
 * `@api-spec/jv` and maps them to tree lines), and `ref-resolvable`, whose references to other documents the engine
 * stage drops (the tree never holds one).
 */
import { defineRule, type Level, type RuleDef } from '../report/index.ts';

export interface EngineRule {
  readonly id: string;
  readonly level: Level;
  readonly title: string;
  readonly description: string;
  /** The native rule ids reported under this id */
  readonly native: readonly string[];
}

export const ENGINE_MAP: readonly EngineRule[] = [
  {
    id: 'OA-001',
    level: 'E',
    title: 'structure',
    description: 'The assembled document is not a structurally valid OpenAPI 3.1 document.',
    native: ['document-structure', 'component-name-valid', 'server-url-present'],
  },
  {
    id: 'OA-002',
    level: 'E',
    title: 'operation-id',
    description: 'An operationId is missing, repeated or not URL-safe.',
    native: ['operation-id-present', 'operation-id-unique', 'operation-id-url-safe'],
  },
  {
    id: 'OA-003',
    level: 'E',
    title: 'parameter-identity',
    description: 'An operation lists two parameters with the same name and location.',
    native: ['parameter-unique'],
  },
  {
    id: 'OA-004',
    level: 'E',
    title: 'path-binding',
    description: 'A path template variable has no path parameter, or a path parameter is not in the template.',
    native: ['parameter-path-declared', 'parameter-path-in-template'],
  },
  {
    id: 'OA-005',
    level: 'E',
    title: 'path-shape',
    description: 'A path has a query string, a trailing slash, or is identical or ambiguous with another path.',
    native: ['path-no-query', 'path-no-trailing-slash', 'path-template-unique', 'path-template-ambiguous'],
  },
  {
    id: 'OA-007',
    level: 'E',
    title: 'security-links',
    description:
      'An operation has no security requirement while the document declares none, or a security requirement names an undefined scheme or an undefined scope.',
    native: ['security-operation-covered', 'security-scheme-declared', 'security-scope-declared'],
  },
  {
    id: 'OA-009',
    level: 'E',
    title: 'server-variables',
    description: 'A server URL uses an undefined variable, an empty enum, or ends with a slash.',
    native: ['server-variable-declared', 'server-variable-enum-non-empty', 'server-url-no-trailing-slash'],
  },
  {
    id: 'OA-011',
    level: 'W',
    title: 'summary',
    description: 'An operation has no summary.',
    native: ['operation-summary'],
  },
  {
    id: 'OA-012',
    level: 'W',
    title: 'responses',
    description: 'An operation documents no success (2xx) or no client error (4xx) response.',
    native: ['operation-response-success', 'operation-response-client-error'],
  },
  {
    id: 'OA-013',
    level: 'W',
    title: 'tags',
    description: 'Tag declarations repeat, or a declared tag has no description.',
    native: ['tag-name-unique', 'tag-description'],
  },
  {
    id: 'OA-015',
    level: 'W',
    title: 'unsafe-markdown',
    description: 'A description holds markdown that renderers treat as unsafe (scripts, event handlers).',
    native: ['markdown-safe'],
  },
  {
    id: 'SC-001',
    level: 'E',
    title: 'schema-type',
    description: 'A schema keyword does not apply to the schema type (items on an object, properties on an array).',
    native: ['schema-keywords-match-type'],
  },
  {
    id: 'SC-002',
    level: 'W',
    title: 'bounds',
    description: 'A lower bound of a schema is greater than its upper bound.',
    native: ['schema-range-consistent'],
  },
  {
    id: 'SC-003',
    level: 'E',
    title: 'enum',
    description: 'An enum value does not match the schema type, or repeats.',
    native: ['schema-enum-matches-type', 'schema-enum-unique'],
  },
  {
    id: 'SC-004',
    level: 'W',
    title: 'required-list',
    description: 'A required field is not defined in properties.',
    native: ['schema-required-declared'],
  },
  {
    id: 'SC-007',
    level: 'W',
    title: 'composition',
    description: 'The schemas an allOf combines cannot all hold for one value.',
    native: ['schema-composition-satisfiable'],
  },
  {
    id: 'EX-003',
    level: 'E',
    title: 'example-shape',
    description: 'An Example Object has both value and externalValue.',
    native: ['example-value-exclusive'],
  },
];

/** Engine rules defined with the core rules because `init` reports them too (`report/sharedRules.ts`). */
const SHARED: ReadonlySet<string> = new Set(['OA-002']);

/** The rule definitions of the engine-backed rules (the shared ones come from the core rules). */
export const ENGINE_RULES: readonly RuleDef[] = ENGINE_MAP.filter((rule) => !SHARED.has(rule.id)).map((rule) =>
  defineRule({
    id: rule.id,
    level: rule.level,
    title: rule.title,
    description: `${rule.description} Reported by the lint engine on the assembled document, mapped back to the tree file and line.`,
    fixability: 'manual',
    action: 'Correct the node in the migration.',
    templates: { engine: 'The assembled document breaks the OpenAPI rule {code}.' },
  }),
);

/** Native rule id → engine rule. */
export const BY_NATIVE_ID: ReadonlyMap<string, EngineRule> = new Map(
  ENGINE_MAP.flatMap((rule) => rule.native.map((code) => [code, rule] as const)),
);
