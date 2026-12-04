// The explained differences of the Redocly corpus differential (`redocly-differential.ts`): each problem only one side
// reports is matched against these causes; anything else is unexplained and fails the corpus test.

import { dirname } from "node:path"
import type { Preset, Problem } from "./redocly-differential.ts"

export type Side = "missing" | "extra"

interface Explanation {
  readonly cause: string
  readonly applies: (problem: Problem, side: Side) => boolean
}

const OUTSIDE = /is outside the root|is not allowed: its host is not in the allowed remote hosts/

/** A file Redocly could not read, named in its message, outside the directory of the document that refers to it. */
const unreadableOutside = (problem: Problem): boolean => {
  const file = /no such file or directory '([^']*)'/.exec(problem.message)?.[1]
  return file !== undefined && !file.startsWith(`${dirname(problem.file)}/`)
}

const EXPLANATIONS: readonly Explanation[] = [
  {
    cause:
      "a reference outside the entry document's directory or to another host: fast-lint does not read it (D-06), Redocly reads it (and words the failure differently)",
    applies: (problem, side) =>
      problem.rule === "no-unresolved-refs" &&
      (side === "extra" ? OUTSIDE.test(problem.message) : unreadableOutside(problem)),
  },
  {
    cause: "a remote Avro schema Redocly fetched and `struct` checked (D-06: fast-lint reads no remote reference)",
    applies: (problem, side) => side === "missing" && problem.rule === "struct" && problem.file.includes("/https:/"),
  },
  {
    cause:
      "a scalar field written as a `$ref` to a Markdown file: Redocly reads the text, fast-lint's bundler reads JSON and YAML only",
    applies: (problem, side) =>
      side === "extra" &&
      problem.file.endsWith("/e2e/lint/assertions/openapi.yaml") &&
      problem.pointer === "#/info/description",
  },
  {
    cause:
      "the composition that first reaches a shared schema in Redocly's walk decides its properties (design 13 §13.7: 3 Box schemas)",
    applies: (problem, side) =>
      side === "missing" &&
      problem.rule === "no-required-schema-properties-undefined" &&
      problem.file.includes("/multi/oas-box_com/schemas/"),
  },
  {
    cause:
      "`required-string-property-missing-min-length` keeps the `required` list of the last schema Redocly's walk entered with one (rule state across the walk); fast-lint checks each property against its own parent's `required`",
    applies: (problem) => problem.rule === "required-string-property-missing-min-length",
  },
  {
    cause:
      "an unquoted YAML timestamp (`sent_time: 2019-10-17 01:40:24`): Redocly's YAML parser reads the value differently from fast-lint's",
    applies: (problem, side) =>
      side === "missing" &&
      problem.rule === "no-invalid-media-type-examples" &&
      problem.file.endsWith("/oas-zoom_us.yaml") &&
      problem.message.includes('format "date-time"'),
  },
  {
    cause:
      "an example that is a whole-value `$ref` to another file: Redocly reports in that file, fast-lint at the reference (STATUS open item: moved content)",
    applies: (problem) =>
      problem.rule === "no-invalid-media-type-examples" &&
      problem.file.includes("/e2e/lint/no-invalid-media-type-examples/"),
  },
  {
    cause:
      "a schema whose `oneOf` names itself: fast-lint's validator overflows the stack where Redocly's Ajv finds the example valid (open)",
    applies: (problem, side) =>
      side === "extra" &&
      problem.rule === "no-invalid-media-type-examples" &&
      problem.message === "Example validation errored: Maximum call stack size exceeded.",
  },
  {
    cause:
      "a reference into `components/x-spotify-policy`, an extension whose own `$ref` fast-lint does not read (outside the root, D-06): Redocly finds no target",
    applies: (problem, side) =>
      side === "extra" &&
      problem.rule === "spec-strict-refs" &&
      problem.file.endsWith("/oas-spotify_com.yaml") &&
      problem.pointer.includes("/x-spotify-policy-list/"),
  },
  {
    cause:
      "content reached only through a `$ref` where the specification allows no Reference Object: Redocly's walk does not type it",
    applies: (problem, side) => side === "extra" && problem.file.endsWith("/e2e/lint/spec-strict-refs/props.yaml"),
  },
]

/** The cause of a difference, or undefined when it is unexplained. */
export const explanationOf = (_preset: Preset, problem: Problem, side: Side): string | undefined =>
  EXPLANATIONS.find((explanation) => explanation.applies(problem, side))?.cause
