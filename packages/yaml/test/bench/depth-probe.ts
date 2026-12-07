// One depth of the conformance report's depth check: prints "ok" or the error class.
//   node --conditions=source test/bench/depth-probe.ts <parser> <depth>
import { load, RUNS } from "./conformance.ts"

const [name = "", depthText = "1000"] = process.argv.slice(2)
const depth = Number(depthText)
const text = `${"[".repeat(depth)}x${"]".repeat(depth)}`
try {
  if (name === "tree: @api-spec/yaml load") load(text)
  else RUNS[name]?.(text)
  console.log("ok")
} catch (error) {
  console.log((error as Error).constructor.name)
}
