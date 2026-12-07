// Type tests of the library entries `@api-spec/lint` and `@api-spec/lint/embed` (design chapter 16 §16.4.8, product surface):
// the inputs and options `lint` accepts, the result types, and the internals that must stay out of reach.

import { expectTypeOf } from "expect-type"
import {
  AspecLintError,
  createLinter,
  explain,
  lint,
  loadRuleset,
  type Explanation,
  type LintOptions,
  type LoadedRuleset,
  type Result,
  type SeverityNumber,
} from "@api-spec/lint"
import { lintDocument, type EmbedReport, type HostDocument } from "@api-spec/lint/embed"
import { formatResults } from "@api-spec/lint/reporters"

export const run = async (): Promise<void> => {
  const results = await lint({ text: "openapi: 3.1.0", source: "api.yaml" }, { ruleset: "aspec:recommended" })
  expectTypeOf(results).toEqualTypeOf<Result[]>()
  expectTypeOf(results[0]?.severity).toEqualTypeOf<SeverityNumber | undefined>()
  expectTypeOf(results[0]?.pointer).toEqualTypeOf<string | undefined>()
  const loaded = await loadRuleset("aspec-lint.yaml")
  expectTypeOf(loaded).toEqualTypeOf<LoadedRuleset>()
  expectTypeOf(loaded.files).toEqualTypeOf<readonly string[]>()
  const linter = createLinter({ ruleset: loaded, compat: "redocly", workers: "auto" })
  expectTypeOf(await linter.ruleset()).toEqualTypeOf<LoadedRuleset | undefined>()
  expectTypeOf(await explain("operation-description")).toEqualTypeOf<Explanation>()
  expectTypeOf(new AspecLintError("aborted", "stopped").code).toBeString()
  const host: HostDocument = { data: { openapi: "3.1.0" }, source: "api.json" }
  expectTypeOf(await lintDocument(host, { ruleset: "aspec:recommended" })).toEqualTypeOf<EmbedReport>()
  expectTypeOf(formatResults(results, "json")).toBeString()

  // what must stay internal
  // @ts-expect-error the compiled rules of a loaded ruleset are internal (an opaque handle)
  void loaded.ruleset
  // @ts-expect-error the engine choice is an escape hatch of the command line, not API
  const engine: LintOptions = { engine: "tree" }
  // @ts-expect-error a compiled IR ruleset is not an input
  await lint("api.yaml", { ruleset: { rules: {}, formats: [] } })
  // @ts-expect-error a parsed document is not a public input
  await lint({ document: { data: {} } })
  void engine
}

// @ts-expect-error the embedding functions are exported by `@api-spec/lint/embed` only
import { lintOperation } from "@api-spec/lint"
// @ts-expect-error the fast-lint alias of the error class is gone
import { FastLintError } from "@api-spec/lint"
export const unused = [lintOperation, FastLintError]
