/**
 * The classification table (AD §7.1, §16.3): every rule id a `ClassifiedChange` carries, with its classes. Columns:
 * `add`, `remove`, `replace` for data the server reads (`in`), `out` for data it writes ("inverted": breaking and
 * non-breaking swap, asd's 3-tuple; "same": the rule is non-directional). Classes: B breaking, R risky,
 * N non-breaking, D deprecated, A annotation. Source: the api-smart-diff 2.0.2 rule (file and rule name), or `aspec`
 * for a construct asd does not have.
 */

/** One row of the classification table. */
export interface ClassificationRow {
  readonly rule: string;
  readonly area: string;
  readonly add: string;
  readonly remove: string;
  readonly replace: string;
  readonly out: string;
  readonly source: string;
}

const INVERTED = 'inverted';
const SAME = 'same';

function row(
  rule: string,
  area: string,
  classes: readonly [string, string, string, string],
  source: string,
): ClassificationRow {
  const [add, remove, replace, out] = classes;
  return { rule, area, add, remove, replace, out, source };
}

/** The classification table: every rule id a `ClassifiedChange` carries. */
export const CLASSIFICATION_TABLE: readonly ClassificationRow[] = [
  row('operation', 'operation (path or webhook)', ['N', 'B', '-', SAME], 'openapi3.rules operationRules'),
  row(
    'parameter',
    'parameter',
    [
      'B if required without schema default, else N; A for ignored headers or the same serialization as an exploded object',
      'B; A for ignored headers or the same serialization',
      'per field',
      SAME,
    ],
    'openapi3.classify paramClassifyRule',
  ),
  row(
    'parameter-required',
    'parameter.required',
    ['B if true without schema default, else N', 'N', 'N with a schema default, else B if it becomes true', SAME],
    'openapi3.classify parameterRequiredClassifyRule',
  ),
  row(
    'parameter-name',
    'parameter name (path renamed, header case)',
    ['-', '-', 'N for a path parameter, A for a header name changed in case', SAME],
    'openapi3.classify parameterNameClassifyRule',
  ),
  row(
    'parameter-style',
    'style, explode, allowEmptyValue, allowReserved of a parameter or header',
    [
      'A when the effective value stays (explode of a primitive: always A), else B; allow*: N (A outside query)',
      'A when the effective value stays, else B; allow*: B',
      'A when the effective value stays, else B; allow*: B unless it becomes true',
      SAME,
    ],
    'openapi3.classify parameterStyle/ExplodeClassifyRule, queryOnly',
  ),
  row(
    'schema-presence',
    'schema of a parameter, header or media type added or removed',
    ['B', 'parameter: B; header, media type: N', 'per keyword', 'parameter: same; else inverted'],
    'openapi3.rules schemaPresenceRule, parameter /schema',
  ),
  row(
    'request-body',
    'requestBody',
    ['B if required, else N', 'B', 'per field', SAME],
    'openapi3.classify requestBodyClassifyRule',
  ),
  row(
    'body-required',
    'requestBody.required, header.required',
    ['B if true', 'N', 'B if it becomes true', 'add N, remove B if it was true, replace B if it stops being true'],
    'openapi3.classify requiredFlagClassifyRule',
  ),
  row(
    'media-type',
    'media type',
    ['N', 'B', 'mapped key: A case only, N parameters only, wildcard narrowed B (out N), generalized N (out B)', SAME],
    'openapi3.classify mediaTypeRenameClassifier',
  ),
  row('encoding', 'media type encoding and its fields', ['B', 'N', 'B', SAME], 'openapi3.rules encodingRules'),
  row(
    'response',
    'response status',
    ['N', 'B for 2xx, else N', 'mapped key: A case only, B code to range, N range to code', SAME],
    'openapi3.classify responseRemoveClassifier, responseRenameClassifier',
  ),
  row(
    'response-header',
    'header (Content-Type ignored: A)',
    ['N (in: B if required)', 'B if required (in: N), else N', 'A case only, else per field', 'see add and remove'],
    'openapi3.classify headerClassifyRule',
  ),
  row(
    'link',
    'response link',
    ['N', 'B', 'operationRef, operationId B; parameters, requestBody N/B', SAME],
    'openapi3.rules linkRules',
  ),
  row('callback', 'callback and its path items', ['N', 'B', 'per operation', SAME], 'openapi3.rules callbacks'),
  row(
    'security',
    'effective security requirements',
    [
      'N (alternative added); B when it takes anonymous access away',
      'B unless anonymous access remains or an added alternative needs less',
      '-',
      SAME,
    ],
    'openapi3.classify operationSecurityClassifyRule, securityItemTuple (as alternative sets)',
  ),
  row(
    'security-scheme',
    'security scheme definition and fields',
    [
      'N; fields: type, name, in, scheme, flows B, URLs B (refreshUrl N)',
      'N; fields: N (refreshUrl B)',
      'B; scheme A case only; URLs R; scopes A',
      SAME,
    ],
    'openapi3.rules securitySchemeRules',
  ),
  row('operation-id', 'operationId', ['A', 'A', 'A', SAME], 'openapi3.rules operation "/*"'),
  row(
    'annotation',
    'summary, description, title, tags, externalDocs, servers, info, examples, example, $comment, $id, $schema, xml, x-*',
    ['A', 'A', 'A', SAME],
    'allAnnotation',
  ),
  row('deprecated', 'deprecated', ['D', 'D', 'D', SAME], 'allDeprecated'),
  row('reference-move', '$ref to the same file at another version', ['-', '-', 'A', SAME], 'aspec (AD §7.1)'),
  row('reference', '$ref to another file', ['-', '-', 'B', SAME], 'aspec (AD §7.1)'),
  row(
    'type-keyword',
    'type keyword; one type replaced',
    ['B', 'N', 'N for integer to number, else B', 'add N, remove B, replace N for number to integer, else B'],
    'jsonSchema.classify typeChangeClassifyRule',
  ),
  row(
    'type-member',
    'type list member',
    ['N (A for integer next to number)', 'B (A)', '-', INVERTED],
    'jsonSchema.classify typeItemClassifyRule',
  ),
  row(
    'enum-keyword',
    'enum keyword',
    ['B', 'N', '-', 'add N, remove R'],
    'jsonSchema.classify enumKeywordClassifyRule',
  ),
  row(
    'enum-value',
    'enum value',
    ['N', 'B', '-', 'add R (N when the enum was empty), remove N (R when it becomes empty)'],
    'jsonSchema.classify enumItemClassifyRule',
  ),
  row('enum-order', 'enum order', ['-', '-', 'A', SAME], 'aspec'),
  row(
    'const',
    'const, $dynamicRef',
    ['B', 'N', 'B', 'add N, remove B, replace B'],
    'jsonSchema.classify constraintValueClassifyRule',
  ),
  row(
    'required',
    'required name (names of readOnly properties are not part of requests, writeOnly ones not of responses)',
    ['B unless the property has a default', 'N', '-', 'add N, remove R while the property stays, else B'],
    'jsonSchema.classify requiredItemClassifyRule',
  ),
  row(
    'property',
    'properties name (readOnly properties are not part of requests, writeOnly ones not of responses)',
    [
      'B if required without default, else N; against additionalProperties by schema relation',
      'R (N for a non-object schema)',
      'per keyword',
      'add N, remove B if required, else N',
    ],
    'jsonSchema.classify propertyClassifyRule',
  ),
  row(
    'property-exclusion',
    'property `false` (an exclusion) added or removed',
    ['B', 'N', 'schema to false: B, false to schema: N (shape rule)', 'add N, remove N; replace by the shape rule'],
    'jsonSchema.classify propertyClassifyRule, booleanSchemaClassifyRule',
  ),
  row('properties-order', 'properties order', ['-', '-', 'A', SAME], 'aspec'),
  row(
    'read-only',
    'readOnly (a property leaving or joining requests)',
    ['B if true', 'N', 'B if it becomes true', 'N'],
    'jsonSchema.classify readOnlyClassifyRule (3.1)',
  ),
  row(
    'write-only',
    'writeOnly (a property leaving or joining responses)',
    ['N', 'N', 'N', 'add, replace B if true on a required property, else N'],
    'jsonSchema.classify writeOnlyClassifyRule',
  ),
  row(
    'max-bound',
    'maxLength, maxItems, maxProperties, maxContains (keyword of another type: A)',
    [
      'B (maxItems/maxProperties: N when items: false or a closed object already allowed no more)',
      'N',
      'B if decreased, else N',
      INVERTED,
    ],
    'jsonSchema.classify maxClassifier, countMaxRule',
  ),
  row(
    'min-bound',
    'minLength, minItems, minProperties, minContains (keyword of another type: A)',
    ['B', 'N', 'B if increased, else N', INVERTED],
    'jsonSchema.classify minClassifier',
  ),
  row(
    'numeric-bound',
    'maximum, exclusiveMaximum, minimum, exclusiveMinimum by the effective bound',
    ['B if the bound tightens, A if it stays', 'N', 'B if tighter, N if looser, A if equal', 'tighter N, looser R'],
    'jsonSchema.classify classifyBound',
  ),
  row(
    'multiple-of',
    'multipleOf',
    [
      'B',
      'N',
      'N if the old value is a multiple of the new, else B',
      'add N, remove B, replace N if the new is a multiple of the old, else B',
    ],
    'jsonSchema.classify multipleOfClassifier',
  ),
  row(
    'boolean-flag',
    'uniqueItems',
    ['B if true', 'N', 'B if it becomes true', INVERTED],
    'jsonSchema.classify booleanClassifier',
  ),
  row(
    'pattern',
    'pattern, format',
    ['B', 'N', 'N for a generalization (int32 to int64, float to double, .*), else B', 'add N, remove B, replace B'],
    'jsonSchema.classify constraintGeneralizationClassifyRule',
  ),
  row('default', 'default', ['N', 'B', 'B', 'A'], 'jsonSchema.classify defaultClassifyRule'),
  row(
    'nullable',
    'nullable (OpenAPI 3.0)',
    ['N', 'B if it was true', 'B unless it becomes true', 'B if it becomes true, else N'],
    'openapi3.schema nullableClassifyRule',
  ),
  row(
    'composition-member',
    'oneOf/anyOf branch',
    [
      'N',
      'B unless a remaining branch covers it, else N',
      'per keyword',
      'add B unless another branch covers it, remove N',
    ],
    'jsonSchema.classify branchClassifyRule',
  ),
  row(
    'composition-keyword',
    'oneOf replaced by anyOf with the same branches',
    ['-', '-', 'A when the branches are disjoint by type; oneOf to anyOf N, anyOf to oneOf B', INVERTED],
    'jsonSchema.classify combinerKeyClassifyRule',
  ),
  row('all-of-member', 'allOf part', ['B', 'N', 'per keyword', INVERTED], 'aspec (asd merges allOf before comparing)'),
  row(
    'prefix-items',
    'prefixItems and its positions',
    ['B', 'B if items governs the position, else N', 'per keyword', 'add B if items governs, else N; remove B'],
    'jsonSchema.classify prefixItemsKeywordRule, tupleEntryClassifyRule',
  ),
  row(
    'dependent',
    'dependentRequired, dependentSchemas, patternProperties entries',
    ['B', 'N', 'per entry; names like required', INVERTED],
    'jsonSchema.rules dependentKeywordRule, patternPropertyRule',
  ),
  row(
    'schema-keyword',
    'items, contains, propertyNames, if/then/else branches, contentSchema',
    ['B (items: N when the schema did not validate arrays)', 'N', 'per keyword', INVERTED],
    'jsonSchema.rules onlyAddBreaking, itemsSchemaClassifyRule',
  ),
  row(
    'permissiveness',
    'additionalProperties, additionalItems, unevaluatedProperties, unevaluatedItems',
    ['B if false or a schema, N for true', 'N', 'B if less permissive, else N; two schemas per keyword', INVERTED],
    'jsonSchema.classify permissivenessClassifyRule',
  ),
  row(
    'not',
    'not (inner changes: inverted side, risky reads as breaking)',
    ['N', 'B', 'per keyword', 'add B, remove N'],
    'jsonSchema.rules notClassifyRule',
  ),
  row(
    'conditional',
    'if (A without then/else)',
    ['B', 'N', 'B', 'add N, remove B, replace B'],
    'jsonSchema.classify ifClassifyRule',
  ),
  row(
    'content-encoding',
    'contentEncoding, contentMediaType',
    ['B', 'N', 'B', 'add N, remove B, replace B'],
    'jsonSchema.classify constraintValueClassifyRule',
  ),
  row(
    'discriminator',
    'discriminator, propertyName, mapping values',
    ['N (propertyName B, mapping value N)', 'N (propertyName N, mapping value B)', 'B', SAME],
    'openapi3.schema discriminator rules',
  ),
  row(
    'xml',
    'xml (an annotation unless the media type is XML)',
    ['B', 'B', 'B', SAME],
    'openapi3.schema xmlClassifyRule',
  ),
  row(
    'schema-shape',
    'schema replaced by true, false or another kind of value',
    [
      '-',
      '-',
      'B to false, N to true, else B from true',
      'to false: B at a body root, else N; to true: B; else N from true or at a body root, else B',
    ],
    'jsonSchema.classify booleanSchemaClassifyRule',
  ),
  row('cycle-member', 'member of a reference cycle added, removed or retargeted', ['B', 'B', 'B', SAME], 'aspec'),
  row(
    'constraint',
    'any other schema keyword',
    ['B', 'N', 'B', 'add N, remove B, replace B'],
    'aspec (asd: unclassified; conservative)',
  ),
  row(
    'uncovered',
    'any other OpenAPI field outside an operation, or a malformed value',
    ['B', 'B', 'B', SAME],
    'aspec (conservative)',
  ),
];
