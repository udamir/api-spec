// The inputs of the parser comparison: the corpus's YAML documents (all, the three largest, a small one), its JSON
// documents, and generated documents (deep, wide, anchor-heavy).

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { CORPUS } from "../../test/corpora.ts"

const corpus = (extension: RegExp): string[] =>
  readdirSync(CORPUS)
    .filter((name) => extension.test(name))
    .sort()
    .map((name) => readFileSync(join(CORPUS, name), "utf8"))

const file = (name: string): string => readFileSync(join(CORPUS, name), "utf8")

/** An input: the texts one iteration parses. */
export interface Input {
  readonly name: string
  readonly texts: () => readonly string[]
  readonly note: string
}

const anchors = (count: number, uses: number): string =>
  `defs:\n${Array.from({ length: count }, (_, i) => `  d${i}: &d${i} {type: object, properties: {id: {type: integer}, name: {type: string}}}`).join("\n")}\nuses:\n${Array.from({ length: uses }, (_, i) => `  - *d${i % count}`).join("\n")}\n`

export const INPUTS: readonly Input[] = [
  { name: "corpus", texts: () => corpus(/\.ya?ml$/), note: "49 YAML API descriptions, 17.2 MB" },
  { name: "zoom", texts: () => [file("oas-zoom_us.yaml")], note: "5.0 MB" },
  { name: "stripe", texts: () => [file("oas-stripe_com.yaml")], note: "3.6 MB" },
  { name: "atlassian", texts: () => [file("oas-atlassian_com_jira.yaml")], note: "2.1 MB" },
  {
    name: "small",
    texts: () => Array.from({ length: 100 }, () => file("oas-1forge_com.yaml")),
    note: "1.5 KB, 100 times",
  },
  { name: "json", texts: () => corpus(/\.json$/), note: "30 JSON API descriptions, 32 MB" },
  {
    name: "deep 1k",
    texts: () => [`${"[".repeat(1_000)}x${"]".repeat(1_000)}`],
    note: "flow sequences 1,000 levels deep",
  },
  {
    name: "wide",
    texts: () => [Array.from({ length: 100_000 }, (_, i) => `key${i}: value ${i}`).join("\n")],
    note: "100,000 keys",
  },
  { name: "anchors", texts: () => [anchors(5_000, 100_000)], note: "5,000 anchors, 100,000 aliases" },
]

export const inputNamed = (name: string): Input => {
  const input = INPUTS.find((candidate) => candidate.name === name)
  if (input === undefined) throw new Error(`no input ${name}`)
  return input
}
