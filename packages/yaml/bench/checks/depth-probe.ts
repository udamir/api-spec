// One depth of the conformance depth check (`checks/conformance.ts`): prints "ok" or the error class.
//   node --conditions=source checks/depth-probe.ts <parser> <depth>
import { RUNS } from "../lib/conformance-parsers.ts"

const [name = "", depthText = "1000"] = process.argv.slice(2)
const depth = Number(depthText)
const text = `${"[".repeat(depth)}x${"]".repeat(depth)}`
try {
  RUNS[name]?.(text)
  console.log("ok")
} catch (error) {
  console.log((error as Error).constructor.name)
}
