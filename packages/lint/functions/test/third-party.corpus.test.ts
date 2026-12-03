// Differential test on the third-party suites (FAST_LINT_TEST_CORPUS): every OpenAPI and AsyncAPI document under
// 300 KB is linted by Spectral 6.17.1 with `spectral:oas` or `spectral:asyncapi`, once with Spectral's functions and
// once with fast-lint's; results (or the error Spectral fails with) must be identical. Only file references are
// resolved. A spread sample runs by default; FAST_LINT_FULL=1 runs every document.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { join, relative } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { loadFallback } from "@fast-lint/validator"
import { FULL, spectralCore, spectralParsers, spectralRulesets, swapFunctions, type Js } from "./oracle.ts"

const require = createRequire(import.meta.url)
const refResolver = require("@stoplight/spectral-ref-resolver")
const { resolveFile } = createRequire(require.resolve("@stoplight/spectral-ref-resolver"))(
  "@stoplight/json-ref-readers",
)

const ROOT =
  process.env["FAST_LINT_TEST_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/fast-linter-test-corpus"
const MAX_SIZE = 300_000
const SAMPLE_EVERY = 20

const walk = (dir: string, out: string[]): string[] => {
  for (const name of readdirSync(dir).sort()) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const path = join(dir, name)
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat === undefined) continue
    if (stat.isDirectory()) walk(path, out)
    else if (/\.(json|ya?ml)$/.test(name) && stat.size < MAX_SIZE) out.push(path)
  }
  return out
}

const API = /^\s*["']?(openapi|swagger|asyncapi)["']?\s*:/m

let found: string[] | undefined

const documents = (): string[] => {
  if (found !== undefined) return found
  const all = existsSync(ROOT) ? walk(ROOT, []).filter((file) => API.test(readFileSync(file, "utf8"))) : []
  found = FULL ? all : all.filter((_, i) => i % SAMPLE_EVERY === 0)
  return found
}

const lint = async (ruleset: Js, file: string): Promise<string[]> => {
  const resolver = new refResolver.Resolver({ resolvers: { file: { resolve: resolveFile } } })
  const spectral = new spectralCore.Spectral({ resolver })
  spectral.setRuleset(ruleset)
  const parser = file.endsWith(".json") ? spectralParsers.Json : spectralParsers.Yaml
  try {
    const results = await spectral.run(new spectralCore.Document(readFileSync(file, "utf8"), parser, file))
    return results.map((r: Js) =>
      JSON.stringify({ code: r.code, message: r.message, path: r.path, severity: r.severity, range: r.range }),
    )
  } catch (error) {
    return [`throws ${(error as Error).message}`]
  }
}

const variants = (definition: Js): [Js, Js] => [definition, swapFunctions(definition)]

describe.skipIf(documents().length === 0)("third-party documents with fast-lint's functions", () => {
  it("gives Spectral's results", async () => {
    expect(await loadFallback()).toBe(true)
    const oas = variants(spectralRulesets.oas)
    const asyncapi = variants(spectralRulesets.asyncapi)
    let results = 0
    const files = documents()
    const diffs: string[] = []
    for (const file of files) {
      const isAsyncApi = /^\s*["']?asyncapi["']?\s*:/m.test(readFileSync(file, "utf8"))
      const [expected, actual] = isAsyncApi ? asyncapi : oas
      const want = await lint(expected, file)
      const got = await lint(actual, file)
      results += want.length
      if (JSON.stringify(want) !== JSON.stringify(got))
        diffs.push(
          `${relative(ROOT, file)}\n  - ${want
            .filter((r) => !got.includes(r))
            .slice(0, 3)
            .join("\n  - ")}\n  + ${got
            .filter((r) => !want.includes(r))
            .slice(0, 3)
            .join("\n  + ")}`,
        )
    }
    console.log(
      `third-party differential: ${files.length} documents, ${results} results, ${diffs.length} documents with differences`,
    )
    expect(diffs).toEqual([])
  })
})
