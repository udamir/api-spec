// `@api-spec/lint/cli` (internal: no compatibility guarantee, may change in any release): the `aspec lint` command group
// the `@api-spec/cli` package runs. `run(argv, io)` takes `argv` in the group's own form (`lint <documents..>`, `explain <id>`,
// `migrate`, `convert`, `config print`) and the process IO (`processIO(process)`); it resolves to the exit code.

export { processIO, run } from "@api-spec/lint-cli"
export type { CliIO, RunHooks } from "@api-spec/lint-cli"
export type {
  JsonPath,
  LintResult,
  Position,
  Range,
  RelatedLocation,
  Segment,
  SeverityNumber,
  Suggestion,
} from "@api-spec/lint-core"
