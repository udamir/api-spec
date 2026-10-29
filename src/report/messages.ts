/**
 * Message templates (DD §6.11.3). The rendered text contains only CLI-authored words and placeholder values that are
 * never API content (rule IDs, counts, keyword names from fixed lists, use classes). API content goes to `actual`,
 * `expected` and `context` only.
 */
const T: Record<string, string> = {
  // inventory and parse
  'IN-001:*': 'The file is not valid YAML or holds more than one document.',
  'IN-002:*': 'A mapping key is repeated in the same mapping.',
  'IN-003:*': 'The file uses a YAML feature outside the JSON data model (alias, anchor, tag, non-scalar key or non-finite number).',
  'IN-004:*': 'The file contains unresolved merge-conflict markers.',
  'IN-006:template-missing': 'The named template does not exist.',
  'IN-006:manifest-invalid': 'The manifest does not match its schema at the reported pointer.',
  // layout
  'TR-001:unknown-entry': 'The file is not recognized by any layout rule.',
  'TR-002:kind-mismatch': 'The file content does not match the kind its location requires.',
  'TR-003:extension': 'Tree files use the .yaml extension.',
  'TR-003:name-encoding': 'The file or folder name is not in canonical encoding.',
  'TR-004:case-collision': 'The name collides with another name after ASCII case folding.',
  'TR-005:route-form': 'The route extension is missing, duplicated or malformed.',
  'TR-008:empty-operation': 'The operation folder has no operation.yaml.',
  'TR-010:route-collision': 'Another operation folder uses the same route or an equivalent path template.',
  'TR-012:operation-id-field-redundant': 'operationId repeats the folder name.',
  'TR-012:operation-id-field-mismatch': 'operationId differs from the folder name.',
  'TR-013:model-name-unique': 'The schema name is already used by another schema file.',
  'TR-015:name-length': 'The path exceeds the length budget.',
  'TR-016:root-index': 'The paths and webhooks index of openapi.yaml does not match the operation files.',
  // graph
  'RF-001:boundary': 'The reference leaves the tree boundary.',
  'RF-002:target-missing': 'The referenced file does not exist.',
  'TR-006:ref-spelling': 'The reference is not a relative whole-file reference; the target is proven, so the spelling can be fixed.',
  'TR-006:ref-fragment': 'The reference carries a fragment; only whole-file references are allowed.',
  'TR-006:defs': 'The schema uses $defs; each entry must be its own local schema file.',
  'TR-006:operation-ref': 'The link uses operationRef; the tree names operations by operationId.',
  'IS-001:cross-operation': 'The reference points into another operation folder.',
  'IS-009:error-model-use': 'A shared error model is reached from a {use} use; error models are only for error responses.',
  'SC-012:ref-sibling': 'A validation keyword sits next to a reference to a shared simple type, enum or error model.',
  'IS-004:exception-expired': 'The sharing exception has expired on the reference date.',
  'IS-004:exception-in-use': 'A sharing exception is in use.',
  // links
  'IS-013:unpaired-outgoing': 'The link has no paired line in its target.',
  'IS-013:unpaired-incoming': 'The paired line has no link back from the named file.',
  'IS-013:missing-member': 'The paired line names a file that does not exist.',
  'IS-013:dangling-origin': 'The copy links to an origin that does not exist.',
  'IS-013:missing-target': 'The link names a file that does not exist.',
  'IS-013:malformed': 'The link line is malformed or of an unknown kind.',
  'IS-013:copy-with-copies': 'A copy also lists copies; links must form a star.',
  'IS-013:origin-with-copy-of': 'An origin also links to another origin; links must form a star.',
  'IS-013:two-outgoing': 'The file has more than one copy-of or derived-from line.',
  'IS-013:wrong-target-kind': 'The link target is of a kind the link does not allow.',
  'IS-013:dangling-group': 'The copy group has no origin.',
  'IS-012:copy-drift': 'The copy differs structurally from the reference member at {count} pointer(s).',
  'IS-014:annotation-drift': 'The copy differs in documentation from the reference member at {count} pointer(s).',
  'IS-006:duplicate-of-group': 'The unlinked schema has the same structure as an existing copy group.',
  'IS-006:duplicate-shape': 'The unlinked schema has the same structure as {count} schema(s) in other operations.',
  // schema
  'IS-003:not-object': 'The shared enum is not a Schema Object.',
  'IS-003:keyword-not-allowed': 'The keyword is not allowed in a shared enum.',
  'IS-003:enum-type': 'A shared enum has exactly one scalar type, optionally with "null".',
  'IS-003:no-values': 'The shared enum has neither enum nor a oneOf of const values.',
  'IS-003:oneof-not-const': 'A oneOf member of a shared enum is not a const value.',
  'IS-003:nullable-without-null': 'The enum type allows null but null is not among the values.',
  'IS-010:not-object': 'The simple type is not a Schema Object.',
  'IS-010:enum-in-type': 'A simple type uses enum or const; enums belong in shared/enums/.',
  'IS-010:keyword-not-allowed': 'The keyword is not allowed in a simple type.',
  'IS-010:type-not-scalar': 'A simple type has exactly one scalar type, optionally with "null".',
  'SC-011:implicit-mapping': 'The discriminator mapping does not list {count} selectable schema(s).',
  'SC-013:default-invalid': 'The default value is not valid against its schema ({keywords}).',
  // format
  'NM-002:field-order': 'The object fields are not in the fixed-field priority order.',
  'GR-003:inline-object-size': 'The inline object declares {count} properties (threshold {threshold}).',
  'EX-001:inline-example': 'The Example Object is embedded; examples live in the operation’s examples/ files.',
  'EX-001:schema-examples': 'The local schema has inline examples; use x-aspec-examples bindings to example files.',
  // assembled and engine
  'GR-008:route-integrity': 'Two operations bind the same method to equivalent path templates.',
  'OA-001:engine': 'The assembled document fails OpenAPI structure validation (engine rule {code}).',
  'OA-002:engine': 'The operationId check failed on the assembled document (engine rule {code}).',
  'OA-002:operation-id-duplicate': 'The operationId is used by more than one operation, including callbacks and webhooks.',
  'OA-002:operation-id-missing': 'The callback operation has no operationId.',
};

export function messageText(rule: string, template: string, vars: Record<string, string | number>): string {
  const t = T[`${rule}:${template}`] ?? T[`${rule}:*`] ?? (rule.startsWith('OA-') || rule.startsWith('SC-') || rule.startsWith('EX-') ? T['OA-001:engine']!.replace('structure validation', `rule ${rule}`) : `Rule ${rule} reported a finding.`);
  return t.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}

export function templateIds(): string[] { return Object.keys(T); }
