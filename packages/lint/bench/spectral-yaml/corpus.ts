// The YAML inputs of the loader benchmarks (a copy of `@api-spec/yaml`'s `corpusYaml`, `test/corpora.ts`): the corpus's linted
// YAML documents (FAST_LINT_CORPUS), its three largest, and a small one.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

export const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"

export interface Input {
  readonly name: string
  readonly text: string
}

export const corpusYaml = (): Input[] =>
  readdirSync(CORPUS)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
    .map((name) => ({ name, text: readFileSync(join(CORPUS, name), "utf8") }))

export const LARGE = ["oas-zoom_us.yaml", "oas-stripe_com.yaml", "oas-atlassian_com_jira.yaml"]
export const SMALL = "oas-1forge_com.yaml"
