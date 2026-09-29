# Decision 4 — primary lint engine

**Status:** proposed by POC E-13 (Track C), 2026-09-28. The margin is operational (run time and memory), not functional: both engines pass the E-13 criteria with small custom replacements, so Spectral remains a close fallback. **Decision:** `@redocly/openapi-core` 2.54.3 is the primary lint engine; Spectral (`spectral-core` 1.23.1, `spectral-rulesets` 1.22.7) stays behind the same `LintEngine` adapter as the fallback and can be selected with `--engine spectral`. This reverses the working assumption of the DD (Spectral), on the evidence below.

## Question

Which engine runs the reference §6 rule map on the assembled tree document, and are its findings mapped to the right tree file, pointer and line (HLD §5.2, DD §6.10.3)?

## Method

Both adapters (`src/lint/engines/spectral.ts`, `src/lint/engines/redocly.ts`) receive the canonical text of the assembled document (`src/lint/lintDoc.ts`: assembled tree with example files and `x-apispectree-examples` bindings materialized) as one in-memory document, with a resolver that refuses every external reference. Both run the same rule map (`src/lint/engines/ruleMap.ts`, 14 public rules). Measurements come from `poc/E-13/E-13.test.ts` and are recorded in `poc/results/E-13.json`:

- coverage: one positive fixture per public rule of the map (`poc/E-13/fixtures.ts`, reference §16 style) on a clean base document that both engines pass with zero findings (TC-E13-05);
- false positives: 15 valid OpenAPI 3.1 documents using 2020-12 keywords (type arrays with `null`, `const`, `prefixItems` with `items: false`, `dependentRequired`, `if/then/else`, `unevaluatedProperties`, `patternProperties`, `propertyNames`, numeric exclusive bounds, `$ref` with siblings, schema `examples`, `content*`, `$comment`, a webhooks-only document, a nullable enum), plus the sample tree's untagged callback and webhook operations (TC-E13-06);
- mapping precision: structural errors placed in a path parameter, in a callback operation, in a local schema, a shared enum and an export, checked for file, pointer and line (TC-E13-07 to 09);
- run time and memory on the assembled document of the Track D generator's 500-operation tree (2,550 files, 1.39 MB of canonical YAML): three alternating in-process runs per engine (median), plus one cold run per engine in a fresh process for run time and peak RSS (`poc/E-13/engineProbe.ts`) (TC-E13-12).

## Results

| Criterion | Spectral | Redocly |
| --- | --- | --- |
| Rule-map coverage on reference fixtures | 14 / 14 | 13 / 14 (no equivalent of `array-items`: SC-005) |
| False positives on valid 3.1 documents | 1: `array-items` rejects `prefixItems` with `items: false` | 0 |
| Semantic false positives against the reference | 0 | `operation-tag-defined` fires for operations without tags (callbacks, webhooks); reference OA-013 only rejects undeclared tags |
| Mapping precision (file, pointer, line) | 5 / 5 | 5 / 5 |
| Duplicate `operationId` involving a callback | not detected | detected (located at an invented pointer, see below) |
| Resolver attempts on the refusing resolver | reported, mapped to an internal defect | reported, mapped to an internal defect |
| Run time, 500-operation assembled document (warm median / cold) | 2.0 s / 2.2 s | 0.51 s / 0.58 s |
| Resident memory growth during the cold run (peak RSS) | +156 MB (503 MB) | +47 MB (376 MB) |
| Custom evaluators needed beyond the map | 2: SC-005 (3.1-aware array items), OA-002 callback/webhook uniqueness | 3 small ones: SC-005, OA-013 declared-tag semantics, OA-011 `info.description`; OA-002 uniqueness is kept as a supplement anyway |

## Decision and reasoning

1. Both engines meet the pass criteria of DD §8.4 E-13 once the listed custom replacements exist: every rule of the map is covered or explicitly replaced, no false positive remains on valid 3.1 keywords, and mapping precision is 100 % for both.
2. The difference that decides is cost. The engine run is document-scoped: HLD §5.1 keys engine results by the digest of the whole assembled document, so any edit anywhere invalidates the cached engine result and the next `check` (pre-commit hook, `--staged`) pays the full engine run. On a 500-operation tree that is about 2 s and 150 MB of extra memory with Spectral against 0.5 s and 50 MB with Redocly, about four times less time and a third of the memory; the whole warm `check` of that tree takes a few seconds, so the engine is a large share of the pre-commit loop of HLD §9.2. A first measurement under load from parallel test runs showed 10.2 s against 1.5 s; the ratio held.
3. The coverage gap of Redocly is SC-005, and in the 3.1 profile (HLD §2.6) Spectral's `array-items` is itself wrong for `prefixItems`/`items: false`, so SC-005 needs a custom 3.1-aware evaluator with either engine. The other two Redocly replacements (OA-013 semantics, `info.description` for OA-011) are small.
4. The POC's registry runs only OA-001 and OA-002 through the engine (DD §8.2), so the switch has no effect on the other rules; `PRIMARY_ENGINE` in `src/lint/runner.ts` and the CLI default are `redocly`.

## Consequences and follow-ups

- Implement the SC-005, OA-011 (`info.description`) and OA-013 custom evaluators in phase 3, and disable Redocly's `operation-tag-defined`.
- Keep the OA-002 supplement (`src/lint/rules/assembled.ts`): it walks paths, webhooks and callbacks, names the duplicate at the callback's `operationId`, and makes the result engine-independent. Redocly locates `operation-operationId-unique` at `<operation>/<operationId value>`, a pointer that does not exist in the file; engine uniqueness findings are therefore dropped in favour of the supplement.
- Spectral remains a supported fallback behind the adapter (`--engine spectral`); the E-13 suite runs both engines, so a Redocly regression is visible immediately.
- Revisit if Spectral's run time improves or the engine run can be scoped per operation; the fallback of DD §8.4 ("the other engine as primary with more custom evaluators") is Spectral with SC-005 replaced.
