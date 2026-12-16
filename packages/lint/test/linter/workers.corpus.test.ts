// `lintFiles` on corpus documents: worker threads and result cache hits give exactly the results and rules of one
// thread without a cache, in input order. A sample by default; ASPEC_LINT_FULL=1 takes every document of
// ASPEC_LINT_CORPUS and the multi-file splits. Skipped when the corpus is not there.

import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { createLinter, type LintOptions } from "../../src/linter/index.ts"

/** Every item of an async iterable, in order. */
const collectAll = async <T>(items: AsyncIterable<T>): Promise<T[]> => {
  const all: T[] = []
  for await (const item of items) all.push(item)
  return all
}

const CORPUS =
  process.env["ASPEC_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["ASPEC_LINT_FULL"] === "1"

const SAMPLE = [
  "aas-v2.6.0-streetlights-mqtt.yml",
  "aas-v3.0.0-streetlights_kafka_asyncapi.yml",
  "oas-1forge_com.yaml",
  "oas-amazonaws_com_cloudtrail.yaml",
  "oas-fungenerators_com_taunt.yaml",
  "oas-nebl_io.yaml",
  "oas-pandascore_co.yaml",
  "oas-quotes_rest.json",
  "oas-urlbox_io.json",
  "multi/oas-box_com/openapi.json",
]

const documents = (): string[] => {
  if (!FULL) return SAMPLE.map((name) => join(CORPUS, name))
  const single = readdirSync(CORPUS).filter((name) => /\.(ya?ml|json)$/.test(name))
  const multi = readdirSync(join(CORPUS, "multi")).flatMap((dir) =>
    readdirSync(join(CORPUS, "multi", dir))
      .filter((name) => /^openapi\.(ya?ml|json)$/.test(name))
      .map((name) => `multi/${dir}/${name}`),
  )
  return [...single, ...multi].sort().map((name) => join(CORPUS, name))
}

const cache = realpathSync(mkdtempSync(join(tmpdir(), "aspec-lint-corpus-cache-")))

afterAll(() => rmSync(cache, { recursive: true, force: true }))

const run = async (options: LintOptions) => {
  const linter = createLinter({ cwd: CORPUS, discover: false, ...options })
  const results = await collectAll(linter.lintFiles(documents()))
  return { results, rules: linter.rules() }
}

describe.skipIf(!existsSync(CORPUS))("lintFiles on the corpus", () => {
  it("gives the results of one thread with workers, and from the cache", async () => {
    const single = await run({ workers: 1 })
    expect(single.results.flat().length).toBeGreaterThan(100)
    expect(await run({ workers: 3 })).toStrictEqual(single)
    expect(await run({ workers: "auto", cache })).toStrictEqual(single)
    expect(readdirSync(join(cache, (await import("../../src/linter/version.ts")).VERSION, "results"))).toHaveLength(
      documents().length,
    )
    expect(await run({ workers: 3, cache })).toStrictEqual(single)
  })
})
