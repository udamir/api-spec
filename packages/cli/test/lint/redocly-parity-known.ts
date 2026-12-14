// Known differences of the Redocly parity suite (`redocly-parity.test.ts`): each with its cause and the decision
// behind it. Groups match by key prefix; single cases by exact key (an exact entry for a case that has become
// identical fails the suite).

export interface ParityCase {
  readonly key: string;
  readonly kind: 'unit' | 'e2e' | 'multi';
  readonly file: string;
  readonly name: string;
  readonly config: unknown;
}

export interface Known {
  readonly cause: string;
  readonly decision: string;
  /** True for an entry naming one case (stale when the case is identical). */
  readonly exact: boolean;
}

const OUT_OF_SCOPE = 'out of scope for 1.0 (design 13 §13.8, chapter 14)';
const SOURCES =
  "the test's OpenAPI source descriptions are in Redocly's repository folder `resources/`, which the converted case does not hold";
const SOURCES_DECISION = 'kept: fixture limit (the library loads local source descriptions, D-112)';
const NO_FILE =
  "Redocly's `rules.test.ts` runs this folder without a file argument and Redocly stops (no API given); fast-lint reads the document from stdin, as Spectral's command line does. The folder's own case with its file (`lint.test.ts`) is identical";
const NO_FILE_DECISION = "kept: Spectral CLI 6.17.1's input rules (the document from stdin when none is named)";
const LINT_CONFIG = "`--lint-config` (the severity of Redocly's configuration-file diagnostics)";
const LINT_CONFIG_DECISION =
  'not a fast-lint option: an invalid configuration always fails the run (exit 2) with its diagnostics (D-102)';
const NO_RULES =
  'Redocly refuses a configuration without enabled rules ("No rules were configured", exit 1); fast-lint lints with no rules and reports nothing (exit 0)';
const NO_RULES_DECISION =
  'kept: an empty rule set is not an error (a configuration can switch everything off on purpose)';

const MARKDOWN =
  "a scalar field (`description`) written as a `$ref` to a Markdown file: Redocly reads the text, fast-lint's bundler reads JSON and YAML only and `struct` sees the Reference Object";
const MARKDOWN_DECISION = 'open: references to text files in scalar fields';
const SCALAR_REF =
  "a scalar field of a declared extension (`x-codeSamples[].source`) written as a `$ref` to a file that is not JSON or YAML: Redocly checks the resolved value (none), fast-lint's `struct` sees the Reference Object";
const SCALAR_REF_DECISION = MARKDOWN_DECISION;
const COMPONENT_CHAIN =
  '`component-name-unique` on schemas reached through a chain of `$ref`s across files (a re-exported schema, a composed `$ref` with its own `title`): fast-lint names the component after the final target';
const COMPONENT_CHAIN_DECISION = "open: the port follows Redocly's naming for direct references only";

/** Differences shared by every case whose key starts with the prefix. */
const GROUPS: readonly (readonly [string, string, string])[] = [
  ['unit:graphql/', 'GraphQL SDL linting', OUT_OF_SCOPE],
  ['unit:overlay1/', 'Overlay documents', OUT_OF_SCOPE],
  ['unit:respect/', 'Respect (Arazzo test runner) rules', OUT_OF_SCOPE],
  ['unit:catalog-entity/', 'Redocly catalog entities', OUT_OF_SCOPE],
  ['e2e:graphql-', 'GraphQL SDL linting', OUT_OF_SCOPE],
  ['e2e:openrpc-', 'OpenRPC documents', OUT_OF_SCOPE],
  ['e2e:lint-config: ', LINT_CONFIG, LINT_CONFIG_DECISION],
];

/** Single cases. */
const CASES: Readonly<Record<string, readonly [string, string]>> = {
  'e2e:extends-empty-array': [NO_RULES, NO_RULES_DECISION],
  'e2e:arazzo-1-1-valid-description': [NO_FILE, NO_FILE_DECISION],
  'e2e:arazzo-malformed-source-descriptions': [NO_FILE, NO_FILE_DECISION],
  'unit:arazzo/__tests__/spec-step-operationId-resolved.test.ts › reports the steps whose operationId does not resolve to an operation':
    [SOURCES, SOURCES_DECISION],
  'unit:arazzo/__tests__/spec-step-operationId-resolved.test.ts › reports a plain operationId that several source descriptions define':
    [SOURCES, SOURCES_DECISION],
  'e2e:turn-off-rules': [NO_RULES, NO_RULES_DECISION],
  'e2e:lint.test.ts: skip-rules': [
    "`--skip-rule` is a Redocly CLI option fast-lint's command line does not have (exit 2)",
    'kept: rules are switched off in the configuration (`rules: { id: off }`)',
  ],
  'e2e:default-message-override': [
    '`message` overrides of built-in rules in `redocly.yaml` (root and per API) are not applied, and a problem in content reached through a whole-value `$ref` to another file is reported at the reference',
    'open (STATUS wave 3a open items: per-API message overrides, moved content)',
  ],
  'e2e:no-invalid-media-type-examples': [
    'an example that is a whole-value `$ref` to another file: Redocly reports in that file (`example.yaml#/`), fast-lint at the reference',
    'open (STATUS wave 3a open item: moved content)',
  ],
  'e2e:no-invalid-media-type-examples-recursion-oneOf': [
    'a schema whose `oneOf` names itself: fast-lint\'s validator overflows the stack ("Example validation errored: Maximum call stack size exceeded.") where Redocly\'s Ajv finds the example valid',
    'open: validator recursion guard for self-referencing compositions',
  ],
  'unit:common/__tests__/no-unresolved-refs.test.ts › should report on unresolved $ref yaml error': [
    'a referenced file that is not valid YAML: fast-lint reports its parser diagnostic in that file; Redocly reports `no-unresolved-refs` at the reference and "Failed to parse" in the file, with js-yaml\'s wording',
    "kept: parser diagnostics are fast-lint's own (D-102)",
  ],
  'unit:common/__tests__/spec-ref-siblings.test.ts › reports a Schema $ref sibling in OpenRPC': [
    'OpenRPC documents',
    OUT_OF_SCOPE,
  ],
  'unit:common/__tests__/struct.test.ts › should not report on Overlay 1.1 fields': ['Overlay documents', OUT_OF_SCOPE],
  'unit:common/__tests__/struct.test.ts › should not report on Overlay 1.2 reusable actions': [
    'Overlay documents',
    OUT_OF_SCOPE,
  ],
  'unit:oas2/__tests__/struct/referenceableScalars.test.ts › should not report $ref description': [
    MARKDOWN,
    MARKDOWN_DECISION,
  ],
  'unit:oas3/__tests__/struct/referenceableScalars.test.ts › should not report $ref description': [
    MARKDOWN,
    MARKDOWN_DECISION,
  ],
  'unit:oas3/__tests__/component-name-unique.test.ts › should use the component key of a re-exported schema': [
    COMPONENT_CHAIN,
    COMPONENT_CHAIN_DECISION,
  ],
  'unit:oas3/__tests__/component-name-unique.test.ts › should use the title of a composed $ref, not the one it resolves to':
    [COMPONENT_CHAIN, COMPONENT_CHAIN_DECISION],
};

/** Multi-rule cases (`multi-rule.json`): the documents of unit cases with the rules of the engine stage and more. */
const MULTI = 'multi:';
const MULTI_CASES: Readonly<Record<string, readonly [string, string]>> = {
  [`${MULTI}common/__tests__/no-unresolved-refs.test.ts › should report on unresolved $ref yaml error #82`]: [
    'a referenced file that is not valid YAML: fast-lint reports its parser diagnostic in that file (and `struct` on what it parsed); Redocly reports `no-unresolved-refs` at the reference and "Failed to parse" in the file',
    "kept: parser diagnostics are fast-lint's own (D-102)",
  ],
  [`${MULTI}common/__tests__/no-unresolved-refs.test.ts › should not report on nested refs inside specification extensions #86`]:
    [SCALAR_REF, SCALAR_REF_DECISION],
  [`${MULTI}common/__tests__/no-unresolved-refs.test.ts › should not report on nested refs inside specification extensions for 3.1 #87`]:
    [SCALAR_REF, SCALAR_REF_DECISION],
  [`${MULTI}common/__tests__/spec-ref-siblings.test.ts › does not report Path Item siblings, because \`$ref\` is one of its own fields #165`]:
    [
      'an operation of a Path Item reached through a composed `$ref` (a `$ref` with sibling fields) and in `components`: Redocly reports `operation-operationId` (a visitor nested under Path Item) once per Path Item, fast-lint once',
      'kept: one problem per place',
    ],
  [`${MULTI}oas3/__tests__/no-undefined-server-variable.test.ts › should not crash on null server #309`]: [
    '`servers: [null]`: Redocly CLI crashes ("Cannot read properties of null"); fast-lint reports `struct`',
    'kept: a malformed document is reported, not a crash',
  ],
  [`${MULTI}oas3/__tests__/spec-no-invalid-additionalOperations.test.ts › should report only the methods that have their own field in a path item #356`]:
    [
      "the operations written next to a Path Item's `$ref` (a composed `$ref`, OpenAPI 3.2 `additionalOperations`): Redocly runs the operation rules on them, fast-lint does not",
      'open: operation rules on the siblings of a composed Path Item `$ref`',
    ],
  [`${MULTI}oas3/__tests__/struct/referenceableScalars.test.ts › should not report $ref description #404`]: [
    MARKDOWN,
    MARKDOWN_DECISION,
  ],
  [`${MULTI}oas3/__tests__/struct/referenceableScalars.test.ts › should not report invalid $ref on example with doNotResolveExamples #405`]:
    [
      "an `example` written as a `$ref` that does not resolve: Redocly reports `no-unresolved-refs`, fast-lint treats an example's content as data",
      'kept: example values are not references (Spectral, OpenAPI 3.0 `example`)',
    ],
};

/** The known difference of a case, if any. */
export const knownDifference = (item: ParityCase): Known | undefined => {
  const exact = CASES[item.key] ?? MULTI_CASES[item.key];
  if (exact !== undefined) return { cause: exact[0], decision: exact[1], exact: true };
  const group = GROUPS.find(([prefix]) => item.key.startsWith(prefix));
  return group === undefined ? undefined : { cause: group[1], decision: group[2], exact: false };
};
