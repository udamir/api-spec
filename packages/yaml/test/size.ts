// The bundle-size check (`pnpm check:size`, part of `pnpm verify` after the build): each import set of the design's
// size budget (docs/universal-design.md, section 8) bundled from the built package with esbuild (ESM, browser,
// minified), gzip -9, against its budget. A browser build also fails on a Node built-in. Exits 1 over budget.

import { gzipSync } from "node:zlib"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

/** One import set: what it imports from which entry, and its budget in KB (1,000 bytes) of min + gzip. */
interface Budget {
  readonly name: string
  readonly entry: "index" | "emit"
  readonly imports: readonly string[]
  readonly kb: number
}

const BUDGETS: readonly Budget[] = [
  {
    name: "/emit: stringify, yamlScalar, yamlKey",
    entry: "emit",
    imports: ["stringify", "yamlScalar", "yamlKey"],
    kb: 5.5,
  },
  { name: "/emit: yamlScalar, yamlKey", entry: "emit", imports: ["yamlScalar", "yamlKey"], kb: 3 },
  { name: "root: parse", entry: "index", imports: ["parse"], kb: 12 },
  { name: "root: parse, stringify", entry: "index", imports: ["parse", "stringify"], kb: 16.5 },
  { name: "root: parseDocument", entry: "index", imports: ["parseDocument"], kb: 18 },
  { name: "root: patch", entry: "index", imports: ["patch"], kb: 24 },
  {
    name: "root: everything",
    entry: "index",
    imports: ["parse", "parseDocument", "patch", "stringify", "yamlScalar", "yamlKey", "YamlSyntaxError"],
    kb: 26,
  },
]

const DIST = fileURLToPath(new URL("../dist/", import.meta.url))

/** The min + gzip size in bytes of an import set bundled from the built entry. */
const sizeOf = async (budget: Budget): Promise<number> => {
  const result = await build({
    stdin: {
      contents: `export { ${budget.imports.join(", ")} } from "./${budget.entry}.mjs"`,
      resolveDir: DIST,
      loader: "js",
    },
    bundle: true,
    minify: true,
    format: "esm",
    platform: "browser",
    write: false,
    logLevel: "silent",
  })
  const code = result.outputFiles[0]?.contents ?? new Uint8Array()
  return gzipSync(code, { level: 9 }).length
}

const rows: string[] = []
let over = 0
for (const budget of BUDGETS) {
  const kb = (await sizeOf(budget)) / 1000
  const ok = kb <= budget.kb
  if (!ok) over += 1
  rows.push(
    `${ok ? "ok  " : "OVER"} ${kb.toFixed(1).padStart(5)} KB / ${String(budget.kb).padStart(4)} KB  ${budget.name}`,
  )
}
console.log(rows.join("\n"))
if (over > 0) {
  console.error(`@aspec/yaml: ${over} import set(s) over the size budget`)
  process.exitCode = 1
}
