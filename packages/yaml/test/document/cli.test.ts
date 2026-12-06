// `parseDocument`'s JSON model against aspec's CLI's strict parse (`cli.ts`): identical findings, values, ranges by
// pointer and comments on the CLI's own test inputs and fixtures and on the reference corpus. The YAML test suite and
// fuzzed inputs are run by `cli-differential.ts`, which lists each difference with its cause (BENCHMARK.md).

import { existsSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { CORPUS } from "../corpora.ts"
import { corpusYaml } from "../bench/corpus.ts"
import { commentsViaDocument, difference, loadCli, loadCliComments, viaDocument } from "./cli.ts"
import { cliFixtures } from "./cli-differential-inputs.ts"

/** The texts of the CLI's `parse.test.ts` and `comments.test.ts`. */
const CLI_TESTS = [
  'a:\n  b: [1, x]\n  e:\nc: "s"\n',
  "? k\n",
  "a: 1\n",
  "",
  "# only\n",
  "---\n",
  "__proto__: {x: 1}\nconstructor: 2\n",
  "a: 1\n---\nb: 2\n",
  "a: 1\n---\n",
  "a: 1\nb: 2\na: 3\na: 4\n",
  "a: &x 1\nb: *x\n",
  "a: !foo x\n",
  "a: !!binary aGVsbG8=\n",
  "a: !!timestamp 2026-01-01\n",
  "a: !!str 1\n",
  "a: .inf\nb: -.Inf\nc: .nan\n",
  "a: 9007199254740993\nb: 9007199254740992\nc: 33251957256157350\nd: +0012\n",
  "a: 1e400\n",
  "1: x\ntrue: y\n",
  "? \n: 1\n",
  "? [a]\n: 1\n",
  "&k a: 1\n*k : 2\n",
  "200: ok\n~: n\n",
  `${"[".repeat(258)}${"]".repeat(258)}\n`,
  "a: 1\n<<<<<<< ours\nb: 2\n=======\nb: 3\n>>>>>>> theirs\n",
  "# leading\na: 1 # on a\n# before b\nb:\n  # first item\n  - x # on x\n  - y\nc:\n  d: 2\n# trailing\n",
  "x",
  "# doc\n\na: 1\n",
  "# lead\nx # on x\n",
  "a: # empty\n  {}\n",
  "- 1 # one\n",
]

describe("the JSON model against aspec's CLI", () => {
  it("is identical on the CLI's test inputs and fixtures", async () => {
    const cli = await loadCli()
    const comments = await loadCliComments()
    for (const text of [...CLI_TESTS, ...cliFixtures().map(([, fixture]) => fixture)]) {
      expect(difference(viaDocument(text), cli(text)), text).toBeUndefined()
      expect(commentsViaDocument(text), text).toEqual(comments(text))
    }
  })

  it.skipIf(!existsSync(CORPUS))("is identical on the reference corpus", async () => {
    const cli = await loadCli()
    const comments = await loadCliComments()
    for (const { name, text } of corpusYaml()) {
      expect(difference(viaDocument(text), cli(text)), name).toBeUndefined()
      expect(commentsViaDocument(text), name).toEqual(comments(text))
    }
  })

  it("reports a syntax error as the CLI does, at its own position", async () => {
    const cli = await loadCli()
    const text = "a: [1, 2\n"
    expect(viaDocument(text).findings.map((finding) => finding.template)).toEqual(
      cli(text).findings.map((finding) => finding.template),
    )
  })
})
