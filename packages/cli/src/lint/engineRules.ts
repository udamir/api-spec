/**
 * The lint engine's rules (AD §11.2 step 5): Redocly's `recommended` ruleset for OpenAPI 3.1, adapted to a tree, with
 * each Redocly rule exposed under an aspec id. Left out on purpose: `info-license*` and `no-server-example.com`
 * (contract policy, not structure), `no-unused-components` (RV-008 and public models), `spec-ref-siblings` (siblings
 * are projections, AD §5.3), the example rules (EX-005 validates examples with Ajv and maps them to tree lines), and
 * the rules `recommended` turns off.
 */
import { defineRule, type Level, type RuleDef } from '../report/index.ts';

export interface EngineRule {
  readonly id: string;
  readonly level: Level;
  readonly title: string;
  readonly description: string;
  /** Redocly rule ids reported under this id */
  readonly redocly: readonly string[];
}

export const ENGINE_MAP: readonly EngineRule[] = [
  {
    id: 'OA-001',
    level: 'E',
    title: 'structure',
    description: 'The assembled document is not a structurally valid OpenAPI 3.1 document.',
    redocly: ['struct', 'spec-components-invalid-map-name', 'no-empty-servers'],
  },
  {
    id: 'OA-002',
    level: 'E',
    title: 'operation-id',
    description: 'An operationId is missing, repeated or not URL-safe.',
    redocly: ['operation-operationId', 'operation-operationId-unique', 'operation-operationId-url-safe'],
  },
  {
    id: 'OA-003',
    level: 'E',
    title: 'parameter-identity',
    description: 'An operation lists two parameters with the same name and location.',
    redocly: ['operation-parameters-unique'],
  },
  {
    id: 'OA-004',
    level: 'E',
    title: 'path-binding',
    description: 'A path template parameter is not declared, or a declared path parameter is not in the template.',
    redocly: ['path-parameters-defined', 'path-declaration-must-exist'],
  },
  {
    id: 'OA-005',
    level: 'E',
    title: 'path-shape',
    description: 'A path has a query string, a trailing slash, or is identical or ambiguous with another path.',
    redocly: ['path-not-include-query', 'no-path-trailing-slash', 'no-identical-paths', 'no-ambiguous-paths'],
  },
  {
    id: 'OA-007',
    level: 'E',
    title: 'security-links',
    description:
      'An operation has no security requirement while the document declares none, or a security requirement names an undefined scheme or an undefined scope.',
    redocly: ['security-defined', 'security-scopes-defined'],
  },
  {
    id: 'OA-009',
    level: 'E',
    title: 'server-variables',
    description: 'A server URL uses an undefined variable, an empty enum, or ends with a slash.',
    redocly: ['no-undefined-server-variable', 'no-server-variables-empty-enum', 'no-server-trailing-slash'],
  },
  {
    id: 'OA-011',
    level: 'W',
    title: 'summary',
    description: 'An operation has no summary.',
    redocly: ['operation-summary'],
  },
  {
    id: 'OA-012',
    level: 'W',
    title: 'responses',
    description: 'An operation documents no success (2xx) or no client error (4xx) response.',
    redocly: ['operation-2xx-response', 'operation-4xx-response'],
  },
  {
    id: 'OA-013',
    level: 'W',
    title: 'tags',
    description: 'Tag declarations repeat, or a declared tag has no description.',
    redocly: ['no-duplicated-tag-names', 'tag-description'],
  },
  {
    id: 'OA-015',
    level: 'W',
    title: 'unsafe-markdown',
    description: 'A description holds markdown that renderers treat as unsafe (scripts, event handlers).',
    redocly: ['no-unsafe-markdown'],
  },
  {
    id: 'SC-001',
    level: 'E',
    title: 'schema-type',
    description: 'A schema keyword does not apply to the schema type (items on an object, properties on an array).',
    redocly: ['no-schema-type-mismatch'],
  },
  {
    id: 'SC-002',
    level: 'W',
    title: 'bounds',
    description: 'A schema mixes exclusive and inclusive bounds on the same side.',
    redocly: ['no-mixed-number-range-constraints'],
  },
  {
    id: 'SC-003',
    level: 'E',
    title: 'enum',
    description: 'An enum value does not match the schema type, or repeats.',
    redocly: ['no-enum-type-mismatch', 'no-duplicated-enum-values'],
  },
  {
    id: 'SC-004',
    level: 'W',
    title: 'required-list',
    description: 'A required field is not defined in properties.',
    redocly: ['no-required-schema-properties-undefined'],
  },
  {
    id: 'SC-007',
    level: 'W',
    title: 'composition',
    description: 'A composition keyword is used illogically (allOf of one schema, oneOf with incompatible types).',
    redocly: ['no-illogical-composition-keywords'],
  },
  {
    id: 'EX-003',
    level: 'E',
    title: 'example-shape',
    description: 'An Example Object has both value and externalValue.',
    redocly: ['no-example-value-and-externalValue'],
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

/** Redocly rule id → engine rule. */
export const BY_REDOCLY_ID: ReadonlyMap<string, EngineRule> = new Map(
  ENGINE_MAP.flatMap((rule) => rule.redocly.map((code) => [code, rule] as const)),
);
