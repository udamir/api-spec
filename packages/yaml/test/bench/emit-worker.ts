// One cell of the writer comparison in a fresh process:
//   node test/bench/emit-worker.ts <writer> <scalar|key|document> <input> <iterations> <warm-up>
// The writers: `@api-spec/yaml` (the built `dist/emit.mjs`), the viewer's `yamlString` (scalars and keys only), yaml 2.9.1
// `stringify`, js-yaml 4.3.2 `dump`, and `JSON.stringify(v, null, 2)` (documents only). Prints one JSON line: ms per
// iteration (samples), calls per iteration, allocation per iteration (median bytes), the GC share.

import { createRequire } from "node:module"
import { PerformanceObserver } from "node:perf_hooks"
import { getHeapStatistics } from "node:v8"
import type * as Emit from "../../src/emit/index.ts"
import { emitInput } from "./emit-inputs.ts"
import { yamlString } from "./view-yaml-string.ts"

const require = createRequire(import.meta.url)
const yaml = require("yaml") as { stringify: (value: unknown, options?: object) => string }
const jsYaml = require("js-yaml") as { dump: (value: unknown, options?: object) => string }
const emit = (await import(new URL("../../dist/emit.mjs", import.meta.url).href)) as typeof Emit

const [writer = "", kind = "scalar", inputName = "", iterationsText = "10", warmupText = "3"] = process.argv.slice(2)

const VIEW = { quote: "double", multiline: "double" } as const
const YAML_OPTIONS = { lineWidth: 0, aliasDuplicateObjects: false }
const JS_YAML_OPTIONS = { lineWidth: -1, noRefs: true }

type Write = (value: never) => unknown
const WRITERS: Readonly<Record<string, Partial<Record<string, Write>>>> = {
  "@api-spec/yaml": {
    scalar: (s: string) => emit.yamlScalar(s, VIEW),
    key: (s: string) => emit.yamlKey(s, VIEW),
    document: (v: unknown) => emit.stringify(v),
  },
  "viewer yamlString": { scalar: (s: string) => yamlString(s), key: (s: string) => yamlString(s) },
  "yaml 2.9.1": {
    scalar: (s: string) => yaml.stringify(s, YAML_OPTIONS),
    key: (s: string) => yaml.stringify(s, YAML_OPTIONS),
    document: (v: unknown) => yaml.stringify(v, YAML_OPTIONS),
  },
  "js-yaml 4.3.2": {
    scalar: (s: string) => jsYaml.dump(s, JS_YAML_OPTIONS),
    key: (s: string) => jsYaml.dump(s, JS_YAML_OPTIONS),
    document: (v: unknown) => jsYaml.dump(v, JS_YAML_OPTIONS),
  },
  "JSON.stringify": { document: (v: unknown) => JSON.stringify(v, null, 2) },
}

const write = WRITERS[writer]?.[kind] as ((value: unknown) => unknown) | undefined
if (write === undefined) throw new Error(`${writer} has no ${kind}`)
const items = emitInput(inputName, kind)

let gcMs = 0
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) gcMs += entry.duration
}).observe({ entryTypes: ["gc"] })

let sink = 0
const once = (): number => {
  const started = performance.now()
  for (const item of items) sink += (write(item) as string).length
  return performance.now() - started
}
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0

for (let i = 0; i < Number(warmupText); i++) once()
await settle()
gcMs = 0
const samples: number[] = []
const allocated: number[] = []
for (let i = 0; i < Number(iterationsText); i++) {
  const before = getHeapStatistics().total_allocated_bytes
  samples.push(once())
  allocated.push(getHeapStatistics().total_allocated_bytes - before)
}
await settle()
const total = samples.reduce((sum, sample) => sum + sample, 0)
process.stdout.write(
  `${JSON.stringify({ samples, calls: items.length, allocated: median(allocated), gcShare: total === 0 ? 0 : gcMs / total, sink })}\n`,
)
