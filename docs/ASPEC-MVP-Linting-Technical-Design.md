# APIHub MVP — Linting Rules Technical Design

**Version:** 1.0  
**Date:** 14 September 2026  
**Parent design:** APIHub CLI — Minimal OpenAPI MVP, revision 2  
**Deliverable:** implementation specification; no implementation code or embedded sample contracts

## 1. Purpose and boundary

Define the checks required by the three-command MVP: validate, normalize and generate-java. Validation must establish that the entire selected API is structurally valid, locally resolvable, compliant with source-layout policy and supported by the framework-agnostic Java model profile. Normalization repairs only mechanically safe findings. Java generation performs additional compilation checks before CI publishes to Nexus.

This document makes the parent design's lint policy precise. It does not introduce semantic branch merging, backward-compatibility gates, additional protocols, a portal, a service or a publishing command. api-smart-diff is used only to check normalization changes. It is not a branch compatibility requirement.

Initial qualification targets OpenAPI 3.0.x. Each accepted patch version must appear in the distribution's tested dialect list. OpenAPI 3.1.x remains disabled until the full pipeline passes dialect-specific tests; 3.2 is outside the initial MVP. A document labelled 3.0 must not use 3.1-only schema keywords. The CLI never rewrites the declared version to bypass validation.

The rule catalogue below is the proposed product policy. Configurable thresholds are design decisions, not requirements imposed by OpenAPI. Concrete test contracts, report examples and command examples must be separate fixture files; this document intentionally contains none.

## 2. Runtime components and reuse

| Component | Reuse | Required custom responsibility |
| --- | --- | --- |
| eemeli/yaml | YAML document AST, ranges, comments and serialization | JSON-compatible value checks, strict JSON parsing, physical node ownership and safe edits |
| Spectral core and pinned OpenAPI ruleset/functions | OpenAPI structure, operation/path checks, schema/example evaluation | Explicit rule selection, severity mapping, missing contextual checks and source-location mapping |
| udamir/api-ref-bundler | Bundle reference graphs; reference/error hooks | Controlled local loader, target-kind checks, typed traversal and provenance |
| udamir/allof-merge | Supported composition analysis on temporary schema copies | Qualification boundaries; conflicts and unsupported results mapped to findings |
| udamir/api-smart-diff | Explain pre/post effective API changes | Allow only planned structural relocation and canonical ordering; independent loss checks |
| OpenAPI Generator model naming/templates | Java naming and type-generation behavior | Shared naming adapter, restricted models-only feature manifest and dependency allowlist |
| Node.js | File reads, real paths, hashing, graph indexes and reports | Rule runner, coverage, normalization planner and write transaction |

api-ref-bundler expects the application to supply parsing and loading. Do not let Spectral resolve a second, independently fetched copy of the contract: use the same captured document store for its resolver, or a qualified in-memory validation view. Preserve a mapping from that view to physical sources. [Bundler source and options](https://github.com/udamir/api-ref-bundler)

Use upstream public APIs where possible. Reuse individual Spectral functions/tests before writing equivalents. If a function is not a stable export, wrap a pinned ruleset entry instead of depending on an internal file path. Any copied code retains its upstream licence and source/version attribution. No Qubership backend or UI dependency is needed.

## 3. Execution model and internal records

### 3.1 Three representations

**Physical source:** immutable file bytes, parsed AST and document kind. This is authoritative for layout, comments, ordering, file size and fix locations.

**Typed reference graph:** a node is a canonical document URI plus decoded fragment; edges include source pointer, reference kind, expected target kind and affected roots. Schema refs, OpenAPI Reference Objects, operationRef links, discriminator mappings and external examples are distinct edge kinds. Arbitrary payload strings are not edges.

**Effective API:** a valid standard OpenAPI view assembled from managed operation fragments and resolved references. It is used for semantic rules and Java eligibility. A bundled file is never used to measure physical granularity.

Do not fully expand recursive schemas into an unbounded tree. Keep stable node identities and visited sets. Shared definitions are parsed once, while use-context checks may run multiple times.

### 3.2 Required records

| Record | Required fields and meaning |
| --- | --- |
| RunContext | Selected roots, effective policy, tool/dialect versions, immutable file store, source digest, cancellation and limits |
| SourceDocument | Repository-relative path, canonical URI, content hash, bytes, AST, kind, owned/vendor classification |
| NodeOrigin | Physical file/pointer/range, assembled pointer, relocation identity and context when one node has multiple uses |
| RuleDefinition | Stable ID, version, description, stage, typed selector, dependencies, default severity, configurable fields, fix handler or manual reason |
| RuleResult | Findings plus completed, blocked, unsupported or failed coverage state |
| Finding | Rule ID, native code, severity/category, location, related locations, actual/expected, context, fixability and fingerprint |
| FixPlan | Input/policy hashes, ordered file/node operations, preconditions, affected refs, postconditions and findings addressed |

Rules are pure evaluations over captured input. Only the normalization transaction writes source. Rules do not execute Git, Maven or external commands. Java generation owns generator and compilation processes.

### 3.3 Rule classes

**E — error:** required correctness or Java-profile failure. **N — normalization required:** represented as error severity with category normalization; blocks validate. **W — warning:** permitted by default, blocking with strict policy. **I — information:** advisory only. An execution failure is not a lint severity; record incomplete coverage and return a nonzero status.

Fixability is independent of severity: safe, conditional or manual. Conditional means the planner must prove the stated preconditions; it does not mean the AI agent may blindly apply a suggested edit.

## 4. Complete processing sequence

1. Parse CLI arguments and repository configuration. Resolve precedence: CLI root/report options override repository values; the distributed policy defines non-disableable checks. Validate all rule IDs and thresholds before reading contracts.
2. Inventory selected roots, managed routes, declared exports and vendor directories. Capture source/config bytes and hashes. Read each newly discovered dependency once and extend the snapshot digest.
3. Parse roots and dependencies with ranges. Run input rules. Stop dependent checks for malformed nodes, but continue independent roots/files.
4. Classify document roles by configuration and typed reference use. A schema fragment is checked as a schema, not as a complete OpenAPI document.
5. Build the source inventory and run layout/granularity/ordering checks that do not need resolution. Queue referenced parameter sorting until metadata is available.
6. Assemble managed routes into an in-memory standard API. Apply origin-aware URI rebasing; never reinterpret a fragment's relative reference against the assembled root's directory.
7. Resolve the typed closure through the controlled store. Validate targets and record dependency chains. Check declared unused exports as well as operation-reachable nodes.
8. Run the pinned Spectral structural/semantic rule selection. Supplement identified coverage gaps with the catalogue's custom evaluators.
9. Evaluate schemas/compositions, external examples in each applicable use context, and Java eligibility. Do not validate an example merely against its own payload structure.
10. Complete deferred source checks and compute a read-only normalization plan. A failed precondition produces a manual finding, not a speculative repair.
11. Aggregate deterministic findings and coverage. Emit both root summaries and unique physical findings. Persist the requested report atomically.
12. validate ends here. normalize stages eligible fixes, reruns this pipeline and verifies preservation before writing. generate-java runs validation against its exact input snapshot before invoking the generator.

Suggested finite defaults are 10,000 dependency files, 100 MiB captured input, 256 syntax nesting levels and a 120-second validation budget. These are configurable resource controls, not contract restrictions. Reaching a limit returns incomplete coverage; truncating findings must retain a total count and explicit truncation marker and must never change pass/fail.

## 5. Input and dependency rules

All selectors below are typed selectors implemented by the source inventory, not unrestricted recursive searches for a matching property name.

| ID | Level | Detection and location | Fix |
| --- | --- | --- | --- |
| IN-001 syntax | E | Parse each selected/dependency file according to its declared role and extension; report invalid syntax at the parser range | Manual |
| IN-002 duplicate-key | E | Reject repeated mapping keys before conversion to ordinary objects; include both key locations | Manual; choosing a value changes meaning |
| IN-003 json-values | E | Reject unsupported YAML tags, merge keys, aliases, nonstring object keys and nonfinite/lossy numeric values in contract documents; strict JSON grammar for JSON files | Manual; first MVP does not expand aliases |
| IN-004 merge-marker | E | Detect unresolved conflict markers outside quoted/block scalar content; parser errors may be related findings | Manual |
| IN-005 dialect | E | Root version must be in the tested list; schema keyword vocabulary must match its context/dialect | Manual |
| IN-006 configuration | E | Unknown rules/options, invalid thresholds, contradictory roots or overlapping output/input ownership | Manual |
| RF-001 local-boundary | E | Resolve real path and symlinks; dependency must remain inside configured owned/vendor directories; live network reads forbidden | Manual/vendor dependency |
| RF-002 target-exists | E | Resolve file then correctly decode fragment; missing file/pointer/resource reported at referring value with chain | Manual |
| RF-003 target-kind | E | Referenced object must match its consuming slot: Schema, Parameter, Response, Example, Path Item or other permitted kind | Manual |
| RF-004 reference-form | E | Malformed URI/pointer, illegal fragment or unsupported reference mechanism; retain original spelling in diagnostic | Manual |
| RF-005 reference-siblings | E | In 3.0 Reference Object locations, flag sibling content that the spec does not apply; do not silently discard it | Manual |
| RF-006 graph-integrity | E | Detect pure reference cycles without a concrete target and ambiguous duplicate resource identities; allow recursive schema definitions with concrete structure | Manual |
| RF-007 auxiliary-links | E | Validate local operationRef targets, explicit discriminator mappings and managed example links according to their semantics | Manual |
| RF-008 dependency-coverage | E | Every reachable typed dependency and declared export has a known role and is validated; same file can require multiple contextual checks | Manual configuration/source repair |
| RF-009 unused-source | W | Owned contract fragment in configured source directories is neither reachable nor declared export | Manual; never delete automatically |

A duplicate resource identity is an ambiguity, while several refs to one resource are normal. Decode URI fragments and JSON Pointer escaping using standard libraries/functions and test escaped slash, tilde and Unicode. Empty fragments address the document root. A document identity is not a fetch instruction.

For 3.0, schema-level $id/$anchor/$dynamicRef are not silently treated as supported dialect features. Future 3.1 support must introduce resource-scope traversal before enabling them. Normalization must not relocate an unsupported scoped schema.

Refs under examples, defaults and unknown extension payloads are literal data unless an explicitly registered extension defines link semantics. externalDocs URLs and server URLs are descriptive API content, not dependencies to fetch. No network accessibility lint is part of MVP.

## 6. OpenAPI structure and semantic rules

The base structural schema handles field types, allowed object forms, required fields and mutually exclusive fields; custom rules should not duplicate every base-schema keyword check.

| ID | Level | Selector and algorithm | Fix |
| --- | --- | --- | --- |
| OA-001 structure | E | Validate assembled root and each declared fragment in its expected OpenAPI object context | Manual |
| OA-002 operation-id | E | Require nonempty operationId on every operation, including callbacks; index exact IDs per root and report duplicates with related locations | Manual |
| OA-003 parameter-identity | E | Resolve parameters and reject duplicate (in, name) identities within each path-level or operation-level list | Manual |
| OA-004 path-binding | E | Extract path placeholders; compute effective parameters using operation override of path-level identity; require corresponding path parameters with required=true and no unmatched path parameters | Manual |
| OA-005 path-shape | E | Reject query strings in path keys, empty templates and equivalent templated paths with conflicting identities | Manual |
| OA-006 responses | E | Require structurally valid response map and descriptions; preserve exact status/wildcard/default distinctions | Manual |
| OA-007 security-links | E | Resolve schemes in root/operation requirements; validate OAuth scopes where locally declared; respect operation override and anonymous security alternatives | Manual |
| OA-008 parameter-content | E | Enforce schema/content exclusivity, permitted content cardinality, location-specific style and serialization constraints | Manual |
| OA-009 server-variables | E | Check template variables, declarations, defaults and enum membership | Manual |
| OA-010 operation-links | E | Resolve Link operationId/operationRef, enforce exclusivity and check named target parameters where statically knowable | Manual; runtime expressions are not evaluated |
| OA-011 descriptions | W | Missing/blank info, operation, public model/property or parameter descriptions; do not grade natural-language quality | Manual |
| OA-012 success-response | W | Operation has no documented successful response according to pinned Spectral rule | Manual |
| OA-013 tags | W | Operation references an undeclared tag or tag declarations repeat; do not require tags merely for generation | Manual |
| OA-014 header-case-ambiguity | W | Effective header parameters have names differing only by case; retain OpenAPI identity checks separately | Manual |

Header wire names are case-insensitive, but parameter identity validation follows OpenAPI's parameter identity semantics. OA-014 adds a warning for case-only header-name variants that can confuse consumers; do not silently collapse or rename them. Operation-level overrides are not duplicate declarations. An empty security list is a meaningful override, not a missing value.

### Spectral integration map

Select these upstream rule families explicitly and map their findings to the public IDs above: oas3-schema, operation-operationId, operation-operationId-unique, operation-parameters, path-params, path-not-include-query, oas3-operation-security-defined, oas3-server-variables, operation-description, info-description, oas3-parameter-description, operation-success-response and operation-tag-defined. Preserve native code in every mapped finding.

Schema/example families used below include array-items, typed-enum, duplicated-entry-in-enum, oas3-valid-schema-example, oas3-valid-media-example and oas3-examples-value-or-externalValue. Wrap no-$ref-siblings only with dialect/context-specific applicability. Verify the pinned functions' coverage before supplementing them. Disable stock alphabetical global-tag sorting because this policy preserves that order; disable unused-component errors because unused public models are valid exports. Contact, licence, server-host branding, trailing-slash style and singular-tag requirements are not MVP gates. [Spectral rule definitions](https://github.com/stoplightio/spectral/blob/develop/packages/rulesets/src/oas/index.ts)

## 7. Schema and composition rules

| ID | Level | Detection algorithm | Fix |
| --- | --- | --- | --- |
| SC-001 schema-shape | E | Validate every Schema Object, including property/items/additionalProperties and composition members, against supported dialect semantics | Manual |
| SC-002 bounds | E | Reject provable contradictions in numeric bounds, lengths and item/property counts; apply the dialect's exclusive-bound semantics | Manual |
| SC-003 enum | E | Check value types, duplicates using typed JSON equality and constraints supported by evaluator | Manual; never sort/remove values automatically |
| SC-004 required-list | E | Check string elements and duplicates; a required name absent from locally declared properties is not automatically invalid under OpenAPI | Manual |
| SC-005 array-items | E | Require valid items schema for 3.0 arrays; unsupported tuple forms fail dialect/profile checks | Manual |
| SC-006 annotations | E | Reject readOnly and writeOnly both true; validate nullable/type applicability and supported default values without inserting defaults | Manual |
| SC-007 composition | E | Analyze supported allOf intersections; report provable unsatisfiable constraints or unsupported analysis needed for generation | Manual |
| SC-008 discriminator | E | Check discriminator structure/mapping targets; Java profile may reject an otherwise valid construct | Manual |
| SC-009 model-reference-case | W | Distinct public model/property names differ only in case where platform/tooling ambiguity results | Manual |

No general-purpose schema satisfiability solver is required. A schema that is intentionally empty is not automatically repaired. Distinguish proved contradiction, valid supported composition and unknown analysis. Unknown analysis is blocking only when a required Java or preservation decision depends on it; otherwise report the relevant coverage limitation without claiming proof of satisfiability.

Run allof-merge on isolated copies with a pinned option profile and cache by schema/context hash. Preserve original composition, origin and constraints. Do not assume additionalProperties=false across allOf branches behaves like inheritance or that merging property maps preserves it. Keep targeted tests for closed objects, recursion, incompatible types and conflicting enums. [allof-merge project](https://github.com/udamir/allof-merge)

## 8. Granularity rules: control merge-conflict exposure

Granularity is measured on physical owned source before bundling. Vendored files receive correctness checks but layout metrics are informational because normalize does not own them. The proposed defaults preserve the parent design's warning policy; strict validation makes these warnings blocking. Canonical ordering and present-example externalization are blocking even without strict mode.

| ID | Default | Metric and threshold | Fix policy |
| --- | --- | --- | --- |
| GR-001 named-model-file | W | More than one physically defined public named schema per file; pure refs do not count | Conditional: extract complete definitions |
| GR-002 operation-file | W | More than one concrete Operation Object per file, or concrete operation in the managed routing index | Conditional: extract operations with explicit route bindings |
| GR-003 inline-object-size | W | Inline object has more than 5 directly declared properties | Conditional: extract intact schema at safe ref boundary |
| GR-004 object-depth | W | Maximum in-file object nesting exceeds 3 | Conditional where extraction reduces physical depth |
| GR-005 flat-model-width | W | Any object has more than 20 directly declared properties | Manual design decision; file movement does not fix width |
| GR-006 file-size | W | More than 200 canonical nonblank/noncomment lines in owned operation/schema source | Conditional if genuine complete entities can move |
| GR-007 repeated-inline | I | Two or more inline schemas have identical structural fingerprints excluding documentation and source identity | Manual; shared shape is not shared domain identity |
| GR-008 route-integrity | E | Duplicate root/path/method binding, orphan managed route or conflicting inline/managed operation | Manual |
| GR-009 extraction-collision | E | Planned target filenames/public model names collide after supported filesystem normalization | Manual explicit naming mapping |

### Exact metric definitions

A public named schema is a components/schemas export or configured export. A file exporting only references contains no concrete public model definitions. A schema file containing one top-level model and several inline objects passes GR-001 but can fail GR-003/004/005.

Direct property count is the number of immediate properties keys. Do not follow refs, count inherited properties or count pattern matches. Object level starts at 1 for the outer object schema; descending into an object-valued property or array item adds one. Arrays and allOf/oneOf/anyOf containers themselves do not add object levels; nested object schemas do. Memoize physical nodes without following reference edges. Report the deepest physical node and ancestor chain.

Canonical line count uses a virtual serialization with this policy, before extraction, so arbitrary current wrapping cannot evade it. Exclude separate payload files, comments and blank lines. Routing indexes and root lists of external references are excluded from GR-006 to avoid forcing meaningless splits. Report their size informationally if useful.

Report each metric at its owning model/file and attach violating child pointers. Avoid one warning for every ancestor of the same deep leaf. The thresholds trigger when the actual value is strictly greater than the configured maximum.

### Safe extraction constraints

Extraction must move a complete Schema Object to a legal reference position. Preserve its identity, constraints, description and example bindings; rewrite all inbound/outbound refs from resolved targets. In 3.0 do not leave constraints beside a $ref expecting them to apply. Preserve public export names and established filenames. Derive a new nested name from the owner/property path; any ambiguity requires an explicit mapping.

Do not split a wide flat object into artificial allOf fragments, invent domain boundaries, merge similar schemas or rename existing public exports. A normalization plan can fix GR-001 while leaving GR-005 unresolved. Report that distinction. Recursive models are permitted; preserve cycles when relocating them.

## 9. Normalization rules and exact ordering

These are source-policy checks, not OpenAPI validity rules. The same ordering planner powers lint and fix; there must not be a second, slightly different formatter in validate.

| ID | Level | Detection | Safe fix |
| --- | --- | --- | --- |
| NM-001 text-format | N | Owned contract YAML differs from canonical serializer: UTF-8, LF, 2-space indentation, no trailing whitespace outside scalar data, one final newline | Yes if scalar values/comments preserved |
| NM-002 object-field-order | N | Known fixed-field object does not follow its contextual priority table | Reorder entries with attached comments |
| NM-003 named-map-order | N | Contract named map differs from exact Unicode code-point lexical order | Sort keys; do not case-fold or rename |
| NM-004 parameter-order | N | Physical parameter list differs from resolved identity ordering below | Reorder original nodes only after successful resolution |
| NM-005 set-array-order | N | required list or security scope list is not lexically ordered | Sort only; duplicate validation remains separate |
| NM-006 ref-spelling | N | Local file ref contains redundant dot segments/backslashes or unnecessary noncanonical URI encoding | Conditional: prove same canonical target; retain fragment identity |
| NM-007 protected-order | E | A proposed fix changes a protected array/payload order or value | Block transaction; no corrective guessed rewrite |
| NM-008 preservation | E | Proposed structural rewrite changes the effective contract outside the explicit allowed transformation set | Block transaction |
| NM-009 idempotence | E | A second normalization produces a new edit | Block transaction; implementation defect |

### Fixed-field priorities

Fields absent from an object are skipped. Known fields not listed follow these fields lexically; extension keys follow ordinary fields lexically. Unknown extension contents remain opaque. An invalid ordinary field is still rejected by structural validation, not legitimized by sorting.

| Object context | Priority order |
| --- | --- |
| OpenAPI root | openapi, info, servers, tags, externalDocs, paths, components, security |
| Info | title, summary when supported, description, termsOfService, contact, license, version |
| Path Item | $ref, summary, description, servers, parameters, get, put, post, delete, options, head, patch, trace |
| Operation | operationId, summary, description, tags, externalDocs, deprecated, security, servers, parameters, requestBody, responses, callbacks |
| Schema | $ref, title, description, type, format, nullable, readOnly, writeOnly, deprecated, default, enum, discriminator, required, properties, items, additionalProperties, allOf, oneOf, anyOf, not, minimum, exclusiveMinimum, maximum, exclusiveMaximum, multipleOf, minLength, maxLength, pattern, minItems, maxItems, uniqueItems, minProperties, maxProperties, xml, externalDocs, example |
| Parameter | $ref, name, in, description, required, deprecated, allowEmptyValue, style, explode, allowReserved, schema, content, example, examples |
| Header | $ref, description, required, deprecated, style, explode, schema, content, example, examples |
| Request Body | $ref, description, required, content |
| Response | $ref, description, headers, content, links |
| Media Type | schema, example, examples, encoding |
| Example Object | $ref, summary, description, value, externalValue |
| Server | url, description, variables |

This is a formatting policy only: listing $ref alongside other fields does not allow invalid siblings. Scalar quoting is selected by the pinned serializer without changing parsed types; descriptions and examples must retain exact string values. Do not force line wrapping inside documentation or payloads. JSON inputs can be accepted, but normalize produces canonical YAML contract files; raw example file media types remain unchanged.

Named-map sorting applies to paths, components category maps, schema properties, content media types, headers, examples, encodings, links, callbacks and server variables. Component categories themselves sort lexically. Response maps sort three-digit statuses numerically, then supported wildcard ranges, then default, then extensions. Keys are not rewritten to change their spelling/case.

Parameter array order is location rank path, query, header, cookie, then exact parameter name. Invalid locations and unresolved refs block sorting that list. Sort each path-level and operation-level list independently; never combine lists or remove overrides. Preserve the referenced node's original representation. Equal identities remain for OA-003 to reject.

### Arrays that must retain order

Preserve enum, allOf, oneOf, anyOf, servers, security alternatives, global tags, operation tags, tuple-like structures and every unknown extension array. Only required-name arrays and security-scope arrays are treated as sortable sets in MVP. All object/array data beneath example, examples payload values and default is opaque to ordering rules. Do not mistake a payload property called parameters for an OpenAPI parameter list.

Standalone raw payload bytes remain unchanged. When extracting an inline YAML payload, preserve its typed value and internal mapping/array order; compare before/after values independently of the contract diff. Comments move with their original AST entry; ambiguous comment attachment blocks that edit rather than discarding text.

## 10. External example rules

| ID | Level | Detection and handling | Fix |
| --- | --- | --- | --- |
| EX-001 external-source | N | Present contract/schema example is embedded rather than bound to a dedicated file | Conditional extraction preserving value |
| EX-002 one-example-file | N | A managed Example Object file defines multiple independent examples | Conditional split; array-valued payload is still one example |
| EX-003 example-shape | E | Example Object has invalid metadata, conflicting value/externalValue, or raw payload is used in an Example Object reference slot | Manual |
| EX-004 payload-target | E | External payload missing, outside boundary or incompatible with declared payload encoding | Manual |
| EX-005 contextual-validity | E | Supplied instance fails applicable schema in a known request/response/parameter context | Manual; never alter example or schema to fabricate agreement |
| EX-006 evaluation-coverage | E | Mandatory contextual evaluation cannot run for supplied format/schema feature | Report incomplete; implement support or revise declared scope |
| EX-007 bindings | E | Managed schema-example binding has missing target, invalid cardinality or ambiguous source ownership | Manual |

Absence of examples is allowed. Each supplied example is evaluated in every distinct applicable context, with memoization by payload hash, schema identity and direction. An unused exported schema example has neutral context and is evaluated for schema constraints without inventing a request/response direction.

Standard OpenAPI example slots that accept Example Objects use external Reference Objects. A schema-level example value is data; placing $ref inside it would change the example. Use the parent's managed x-apihub-examples binding: an ordered list of local Example Object references, materialized into the standard schema-example slot only in the assembled validation/generation view. In 3.0 permit at most one binding per schema; multiple values need a later defined policy. Standard source and managed binding cannot both define the same slot.

For JSON payloads, reuse Spectral's dialect-aware schema/example evaluator through a custom context adapter. Required readOnly properties are enforced for responses, required writeOnly properties for requests, following the supported OpenAPI semantics. Do not coerce values, insert defaults, remove unknown properties or mutate the instance. Evaluate parameter examples as schema values, not as already URL-encoded strings. Validate supported formats explicitly; unsupported custom formats are reported as unchecked annotations unless the Java profile needs them.

Initial MVP fully evaluates JSON-compatible payloads, including structured suffix JSON media types. For other media, parse/evaluate only qualified formats; an example demanding unsupported XML/binary/multipart evaluation produces incomplete coverage rather than a green validation. externalValue is loaded only from the local dependency store, never fetched. A documented non-JSON operation without examples does not itself require a new example evaluator.

## 11. Java model eligibility rules

Lint checks the source against a versioned capability manifest shared with generate-java. It does not claim generated code compiles until the generation step actually compiles it.

| ID | Level | Detection and outcome | Fix |
| --- | --- | --- | --- |
| JV-001 public-model-name | E | Public object models and generator-relevant nested objects lack deterministic accepted names; use actual generator naming adapter | Conditional extraction for anonymous nested models; otherwise manual |
| JV-002 symbol-collision | E | Model, field, accessor or enum names collide after generator sanitization/case conversion; include all original locations | Manual explicit mapping |
| JV-003 type-support | E | Schema type/format absent from capability manifest, or generator would silently replace a constrained type with Object | Manual profile/source decision |
| JV-004 composition-support | E | oneOf/anyOf/discriminator or allOf case lacks a qualified mapping that preserves required semantics | Manual; no source flattening |
| JV-005 presence | E | Optional-nullable field needs three-state representation that the chosen POJO profile cannot provide | Manual; initial profile rejects unsupported case |
| JV-006 map-semantics | E | additionalProperties policy cannot be represented by selected map/POJO serializer profile | Manual |
| JV-007 framework-extension | E | Recognized generator extensions request forbidden framework/client annotations or types | Manual; allowlist supported extensions |
| JV-008 package-config | E | Invalid Java package/Maven coordinate or unsupported configured JDK/profile | Manual |
| JV-009 contradictory-access | E | Request/response access requirements cannot be represented by the qualified model profile | Manual |

Capability manifest entries contain schema construct, accepted conditions, Java mapping, permitted imports, annotation/serialization behavior and fixture IDs. Default scalar mappings follow the parent design: boxed numeric/boolean types, BigDecimal for unformatted decimal intent, LocalDate/OffsetDateTime, collections/maps and enums. Jackson is allowed; Spring, Quarkus, JAX-RS, HTTP client helpers and Lombok are not.

Keyword constraints such as length or pattern may remain contract metadata without runtime enforcement by the POJO. This is distinct from losing the field's type or null-presence semantics. The report identifies which constraints require consumer-side validation. Do not forbid arbitrary unknown x- extensions, but never pass unapproved code-injection/type-override extensions to generation.

Reuse the pinned generator's naming behavior for lint; do not approximate it with a different regular expression. If a stable naming API is unavailable, pin a narrow adapter and test it against generated names. Compilation checks allowed dependencies and representative JSON serialization after generation. [Java generator options](https://openapi-generator.tech/docs/generators/java/)

## 12. Fix planning and preservation gates

validate reports fixes without applying them. normalize --plan is also read-only. normalize --write performs the following transaction:

1. Reject parsing/reference failures that prevent proving target identity. Select safe and proven conditional fixes only.
2. Create a source-pointer relocation map before rewriting references. Plan extraction, binding replacement, ref rebasing, ordering and formatting in that sequence.
3. Stage the complete affected output closure in a temporary directory. Keep vendor files read-only. Record every create/update/remove and original hash.
4. Reassemble and resolve staged input. Run all required lint checks. Unrelated manual findings may remain, but no new correctness/profile findings may be introduced.
5. Compare the original and staged effective API with api-smart-diff. Reject unplanned changes in every classification, including annotations and non-breaking additions. A relocation may produce representational differences; match these only through the explicit relocation map.
6. Independently verify public identities, constraint trees, security, example values, protected arrays and resolved target identities. Compare cycles using stable graph identities. Do not use a fully flattened allOf view as the only preservation check.
7. Normalize the staged output again and require no edits. Check source/config hashes immediately before commit; stale input aborts the transaction.
8. Apply with a journal/backups and emit completed edits. Roll back on partial failure or report a recoverable failed transaction; never report success with a partially written tree.

No breaking-change finding is required during ordinary validate. The diff dependency belongs to the normalization preservation gate only. [api-smart-diff capabilities](https://github.com/udamir/api-smart-diff)

## 13. Policy configuration and exceptions

The minimal configuration contains supported policy version, roots, owned/vendor directories, declared exports, managed route bindings, granularity thresholds, Java profile and targeted policy exceptions. Default routing granularity warnings are explicit so teams understand that successful non-strict validation does not guarantee small files. CI should use strict mode if granularity is intended as a required team gate.

Syntax, dialect, reference correctness, required OpenAPI structure, mandatory evaluation coverage, preservation and Java capability errors cannot be disabled. Normalization rules cannot be downgraded to warnings. Warning thresholds can be adjusted by repository policy; unknown/negative thresholds fail configuration validation.

An exception identifies an exact policy rule plus root/file/pointer, reason and optional expiry date. It can exempt a legitimate wide/deep model warning; it cannot authorize unresolved references or incompatible Java output. Report exceptions used and unused/stale entries. No broad inline disable-all directive is required for MVP. Policy and exception bytes are included in the run digest so local/CI behavior is traceable.

## 14. AI-friendly diagnostic contract

Reports use a versioned JSON schema and deterministic ordering. stdout contains only JSON when selected; logs go to stderr. The command never prompts. Rule documentation is distributed with the CLI so an agent can obtain the rule meaning without scraping a terminal message.

| Field group | Required information |
| --- | --- |
| Run identity | Report schema version, command, status, root set, source/config digest, policy, dialect and tool versions |
| Finding identity | Stable rule ID/version, native engine code, category, severity, stable fingerprint |
| Location | Repository-relative file, JSON Pointer, 1-based line/column range when available, related locations and affected roots |
| Explanation | Concise cause, actual/expected typed values or metric/threshold, contextual request/response/model identity |
| Remediation | safe/conditional/manual, suggested action, blocking preconditions, optional plan-operation IDs |
| Coverage | Rule/stage completed/blocked/unsupported/failed, reason, affected roots and counts; explicit truncation |
| Fix outcome | Proposed/applied/rejected operations, before/after hashes, resolved findings and remaining findings |

Fingerprints hash rule ID, physical identity and relevant context, excluding line numbers and volatile message text. Do not deduplicate the same payload's failures in different schema/direction contexts; attach shared physical location and retain distinct context IDs. Normalize output paths to repository-relative forward-slash paths without exposing machine-specific directories.

Order findings by file, pointer, rule ID and context. Report a primary missing-reference finding and mark dependent checks blocked rather than emitting hundreds of invented type failures. Missing mappings have an explicit unknown location state; never invent line 1.

## 15. CLI and CI completion semantics

validate writes no source. It exits 0 only when required checks completed, there are no E/N findings and no strict-promoted warnings. normalize --check exits 5 if normalization is needed and no higher-priority blocking condition exists. A valid plan can exit 0 with edits pending; its report explicitly says applied=false. normalize --write exits 1 if unrelated manual lint findings remain after safe changes. generate-java uses the same validation snapshot before packaging.

Keep the parent exit categories: 1 findings/profile failure, 2 invalid options/configuration/dialect request, 3 missing file/reference/tool, 4 internal/I/O/unsafe-preservation failure, 5 normalization needed, 6 incomplete mandatory analysis, 130 cancellation. Where several occur, use precedence cancellation, internal/unsafe failure, configuration, missing prerequisite, incomplete analysis, findings, normalization-needed, success. Report all independent completed findings regardless of exit selection.

The analyst's AI agent edits, validates, plans/applies safe fixes, handles manual findings, then revalidates before review/commit. CI validates committed source with the same effective policy; only then runs generate-java, compiles/verifies the artifact and publishes to Nexus using existing CI/Maven deployment. Nexus credentials, connectivity, publication and version allocation are CI concerns, not contract lint rules.

## 16. Verification and delivery acceptance

Every public rule requires an isolated positive fixture, negative fixture, expected diagnostic and boundary/context fixture. Fixable rules additionally require expected output, preservation and idempotence fixtures. Store each contract and each supplied example in separate files; fixture expectations are separate report files. Do not embed examples in rule descriptions.

Required integration suites:

| Suite | Required coverage |
| --- | --- |
| Parsing | Duplicate keys, scalar preservation, unsupported aliases/tags, conflict markers in and outside legitimate scalar content, exact large numbers |
| References | External fragments, escaped pointers, same-directory/parent paths, symlinks, missing/wrong targets, legal recursion, pure cycles, payload $ref literals, unused exports |
| OpenAPI | Parameter overrides versus duplicates, path binding, callbacks, security override, responses, Link resolution |
| Granularity | Exact threshold and threshold+1, many external refs, nested arrays/composition, wide flat model, vendor files, physical versus expanded size |
| Ordering | Every table context, referenced parameters, duplicate lists, comment attachment, protected arrays, opaque default/example payloads |
| Examples | Standard versus managed bindings, raw array payload, request/response required context, shared example across schemas, invalid/unsupported payload encoding |
| Java | Sanitization collisions, recursive POJOs, optional-nullable rejection, supported maps/allOf, unsupported union, framework extension rejection |
| Fix safety | Complete source relocation, no ref drift, no lost annotations/constraints, unchanged public names, stale writes, rollback, second-run no-op |
| Reports and workflow | Deterministic JSON, physical locations, partial coverage, correct exits, local/CI policy parity and generation blocked on required findings |

Release only after the pinned libraries pass these fixtures jointly. This document specifies intended behavior, not evidence that all upstream libraries already provide it. The custom implementation is limited to typed source/graph handling, the rule adapters/catalogue, granularity/ordering/example rules, Java eligibility, fix preservation and reporting. Reuse upstream validators and model generation; no new general schema engine is part of MVP.

## 17. Standards and source references

OpenAPI object distinctions and contextual validation are based on the [OpenAPI 3.0.3 specification](https://spec.openapis.org/oas/v3.0.3.html). The specification is the authority for validity; the granular source representation, thresholds, ordering, mandatory operation IDs and Java subset are explicit APIHub policy decisions.

Implementation sources: [Spectral OpenAPI rule catalogue](https://github.com/stoplightio/spectral/blob/develop/packages/rulesets/src/oas/index.ts), [Spectral schema evaluator](https://github.com/stoplightio/spectral/blob/develop/packages/rulesets/src/oas/functions/oasSchema.ts), [yaml parser](https://github.com/eemeli/yaml), [udamir/api-ref-bundler](https://github.com/udamir/api-ref-bundler), [udamir/allof-merge](https://github.com/udamir/allof-merge), [udamir/api-smart-diff](https://github.com/udamir/api-smart-diff), [OpenAPI Generator Java documentation](https://openapi-generator.tech/docs/generators/java/).
