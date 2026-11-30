/**
 * allof-merge 1.1.0 keeps the 0.x callbacks (`onMergeError`, `onRefResolveError`) with the same messages, so this table,
 * written for 0.6.8, still maps every message the adapter receives. 1.x fixes most of the silent cases listed below
 * (bounds, number/integer, allOf inside not, oneOf contradictions; if/then/else, unevaluated* and tuples are kept in
 * allOf and reported) and reports them as typed issues (`onIssue`, `MERGE_ISSUES`); the adapter's pre-merge analysis
 * still detects them itself and is therefore conservative. Moving the adapter to `onIssue` is a follow-up.
 *
 * allof-merge 0.6.8 error table (DD §6.7), built from the library's dist/index.mjs (the published source maps do not
 * carry the TypeScript sources; the minified code was pretty-printed and read). Every error path of the pinned version:
 *
 * | Where in the library                         | How it surfaces                                  | Message                                                    | Mapping |
 * | -------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------- | ------- |
 * | jsonSchemaMergeResolver: a keyword resolver  | `onMergeError(message, path, values)`            | "Could not merge values, they are probably incompatible"   | conflict (BD-001), refined below |
 * |   returns undefined (type intersection empty, |                                                  |                                                            |         |
 * |   `const` values differ)                      |                                                  |                                                            |         |
 * | mergeEnum: intersection of `enum` is empty    | same callback, then `enum: []` is kept           | same message                                               | conflict (BD-001) |
 * | the same two cases below a `oneOf`/`anyOf`    | NO callback: the branch is removed from the      | —                                                          | detected by the adapter (branch count check) |
 * |   (allOfResolverHook `ye(path)`)              |   combinator; the callback fires only when fewer |                                                            |         |
 * |                                               |   than 2 branches would remain                   |                                                            |         |
 * | normalize (`fe`): `$ref` not resolvable       | `onRefResolveError(message, path, ref)`,         | "Cannot resolve $ref"                                      | unsupported (BD-003) |
 * |   (external or broken)                        |   node kept as `{ allOf: [...] }`                |                                                            |         |
 * | jsonSchemaMergeResolver: no rule for a key    | thrown Error (unreachable: the "/?" catch-all    | "Merge rule not found for key: <k>"                        | unsupported (BD-003) |
 * |                                               |   rule `last` exists)                            |                                                            |         |
 * | mergeRules: duplicate rule key                | thrown Error (only with custom rules)            | "Cannot merge rules. Duplicate key: <k>. ..."              | unsupported (BD-003) |
 *
 * Silent cases found in the source (no error at all), which the adapter must detect itself:
 * - the catch-all rule "/?" takes the LAST value for every keyword without an explicit rule: `if`/`then`/`else`,
 *   `unevaluatedProperties`, `unevaluatedItems`, `dependentSchemas`, `dependentRequired`, `prefixItems`,
 *   `minContains`/`maxContains`, `content*`, `$comment`, `$id`, and `x-*` extensions;
 * - `format`, `default`, `title`, `description`, `externalDocs` also use `last` (annotations are acceptable, a differing
 *   `format` is not);
 * - `minimum`/`maximum` (and the length, item and property bounds) are merged with max/min without checking that the
 *   interval stays non-empty (`minimum: 10` with `maximum: 5` merges silently);
 * - `type: number` with `type: integer` intersects to nothing (the library compares names), although the schema is
 *   satisfiable: reported as a merge error, which is a library limitation, not a contradiction;
 * - `allOf` inside `not` is not merged (the `not` rule has no `allOf` sub-rule) and stays in the output.
 */
export type ComposeErrorKind = 'conflict' | 'unsupported';

export const ALLOF_MERGE_MESSAGES: { match: RegExp; kind: ComposeErrorKind; source: string }[] = [
  { match: /^Could not merge values, they are probably incompatible$/, kind: 'conflict', source: 'onMergeError (resolver returned undefined, or empty enum intersection)' },
  { match: /^Cannot resolve \$ref$/, kind: 'unsupported', source: 'onRefResolveError (normalize)' },
  { match: /^Merge rule not found for key: /, kind: 'unsupported', source: 'thrown by jsonSchemaMergeResolver' },
  { match: /^Cannot merge rules\. Duplicate key: /, kind: 'unsupported', source: 'thrown by mergeRules' },
];

/** Map a library message; an unknown message is `unsupported`, so an unknown case never passes silently. */
export function mapLibraryMessage(message: string): ComposeErrorKind {
  return ALLOF_MERGE_MESSAGES.find((m) => m.match.test(message))?.kind ?? 'unsupported';
}

/** Keywords with an explicit merge rule in the pinned library's OpenAPI 3.1 profile (draft-06 rules + discriminator). */
export const LIBRARY_RULE_KEYWORDS = new Set([
  'maximum', 'exclusiveMaximum', 'minimum', 'exclusiveMinimum', 'maxLength', 'minLength', 'maxItems', 'minItems', 'uniqueItems',
  'maxProperties', 'minProperties', 'required', 'multipleOf', 'enum', 'type', 'allOf', 'not', 'oneOf', 'anyOf', 'properties', 'items',
  'additionalProperties', 'additionalItems', 'patternProperties', 'pattern', 'readOnly', 'writeOnly', 'example', 'examples', 'deprecated',
  'propertyNames', 'contains', 'dependencies', 'const', '$defs', 'definitions', 'xml', 'externalDocs', 'description', 'title', 'format',
  'default', 'discriminator',
]);

/** Keywords whose presence in any member of a merge makes the merged result semantically different (never silent). */
export const UNSUPPORTED_IN_MEMBERS = new Set(['if', 'then', 'else', 'unevaluatedProperties', 'unevaluatedItems', 'dependentSchemas', '$dynamicRef', '$dynamicAnchor', '$id', '$anchor']);

/** Keywords merged with "last wins" that are annotations: differing values are acceptable (origin reconstruction names the member). */
export const LAST_WINS_ANNOTATIONS = new Set(['title', 'description', 'default', 'externalDocs', '$comment', 'example', 'xml', 'deprecated', 'readOnly', 'writeOnly']);
