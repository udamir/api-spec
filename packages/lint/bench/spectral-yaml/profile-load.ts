// Repeated loads of the corpus YAML for a CPU profile: node --cpu-prof --conditions=source
// bench/spectral-yaml/profile-load.ts [variant module] [tree|parse] [rounds]
import { slug, writeResults } from "../results.ts"
import { corpusYaml } from "./corpus.ts"
const variant = (await import(process.argv[2] ?? "./variant-new.ts")) as {
  loadTree: (t: string) => unknown
  parse: (t: string) => unknown
}
const mode = process.argv[3] ?? "tree"
const texts = corpusYaml().map((input) => input.text)
const started = performance.now()
for (let round = 0; round < Number(process.argv[4] ?? 10); round++) {
  for (const text of texts) {
    if (mode === "tree") variant.loadTree(text)
    else variant.parse(text)
  }
}
const ms = performance.now() - started
writeResults(
  `spectral-yaml-profile-load-${slug(process.argv[2] ?? "variant-new")}-${slug(mode)}`,
  process.argv.slice(2),
  {
    documents: texts.length,
    mode,
    ms: Math.round(ms),
  },
)
console.log(mode, ms.toFixed(0), "ms")
