// Import time of one tool in a fresh process; prints one JSON line. Only Node built-ins are loaded before the timer.
//
//   node lib/startup-worker.ts <none|jv|jv-examples|ajv>
//     none: nothing imported (the process floor); ajv: Ajv with the two dialect builds and ajv-formats, what the
//     benchmarks use for draft 4 and 2020-12

import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const [target = "none"] = process.argv.slice(2)

const load = async (): Promise<void> => {
  if (target === "jv") await import("@api-spec/jv")
  else if (target === "jv-examples") await import("@api-spec/jv/examples")
  else if (target === "ajv") {
    require("ajv-draft-04")
    require("ajv/dist/2020")
    require("ajv-formats")
  }
}

const started = performance.now()
await load()
const importMs = performance.now() - started
process.stdout.write(`${JSON.stringify({ importMs, uptimeMs: performance.now() })}\n`)
