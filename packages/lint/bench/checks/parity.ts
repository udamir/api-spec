// Parity gate of a performance change: two builds of the linter lint the corpus (its single files and the entries of
// its multi-file splits, Stripe included) with every native preset, each build in a process of its own, and their
// results must be the same bytes (`JSON.stringify` of every document's results, in order). Prints the first differences
// and exits 1 when the builds differ.
//
//   node bench/checks/parity.ts <base dist/index.mjs> [new dist/index.mjs = ../dist/index.mjs] [presets=all four]
//
// ASPEC_LINT_CORPUS: the corpus directory. The dumps are written to the repository's `temp/lint-bench-parity/`.

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(import.meta.dirname, "../../../../../speclint-poc/corpus/cache")
const OUT = resolve(import.meta.dirname, "../../../../temp/lint-bench-parity")
const PRESETS = ["aspec:recommended", "aspec:all", "aspec:security", "aspec:spec"]

/** The corpus documents: the single files, then the entry of each multi-file split. */
const documents = (): string[] => {
  const multi = join(CORPUS, "multi")
  return [
    ...readdirSync(CORPUS)
      .filter((name) => /\.(json|ya?ml)$/.test(name))
      .sort()
      .map((name) => join(CORPUS, name)),
    ...(existsSync(multi) ? readdirSync(multi).sort() : []).flatMap((dir) => {
      const entry = readdirSync(join(multi, dir)).find((name) => name.startsWith("openapi."))
      return entry === undefined ? [] : [join(multi, dir, entry)]
    }),
  ]
}

/** Child: lints every document with every preset through one build and writes one line per (preset, document). */
const dump = async (entry: string, file: string, presets: readonly string[]): Promise<void> => {
  const { createLinter } = (await import(pathToFileURL(resolve(entry)).href)) as {
    createLinter: (options: Record<string, unknown>) => { lint(input: string): Promise<unknown[]> }
  }
  const lines: string[] = []
  for (const preset of presets) {
    const linter = createLinter({ ruleset: preset, discover: false })
    for (const document of documents())
      lines.push(`${preset} ${document} ${JSON.stringify(await linter.lint(document))}`)
  }
  writeFileSync(file, `${lines.join("\n")}\n`)
}

const [first, second, ...rest] = process.argv.slice(2)
if (first === "--dump") {
  const [entry = "", file = "", ...presets] = [second, ...rest] as string[]
  await dump(entry, file, presets.length > 0 ? presets : PRESETS)
} else {
  if (first === undefined) throw new Error("usage: node checks/parity.ts <base entry> [new entry] [presets…]")
  const entries = [first, second ?? join(import.meta.dirname, "../../dist/index.mjs")]
  const presets = rest.length > 0 ? rest : PRESETS
  mkdirSync(OUT, { recursive: true })
  const files = entries.map((_, index) => join(OUT, `${index === 0 ? "base" : "new"}.txt`))
  entries.forEach((entry, index) => {
    const run = spawnSync(process.execPath, [import.meta.filename, "--dump", entry, files[index] ?? "", ...presets], {
      stdio: "inherit",
    })
    if (run.status !== 0) throw new Error(`the dump of ${entry} failed`)
  })
  const [base, next] = files.map((file) => readFileSync(file, "utf8").split("\n"))
  let differences = 0
  for (let index = 0; index < Math.max(base?.length ?? 0, next?.length ?? 0); index++) {
    if (base?.[index] === next?.[index]) continue
    if (++differences <= 5) console.log(`differs: ${(base?.[index] ?? next?.[index] ?? "").split(" ", 2).join(" ")}\n`)
  }
  const results = (base ?? []).reduce(
    (sum, line) => sum + (line === "" ? 0 : JSON.parse(line.slice(line.indexOf(" [") + 1)).length),
    0,
  )
  console.log(
    `${presets.join(", ")}: ${(base?.length ?? 1) - 1} lints, ${results} results, ${differences === 0 ? "identical" : `${differences} lints differ`}`,
  )
  if (differences > 0) process.exitCode = 1
}
