// The event parser's events of a file (or stdin) in the YAML test suite's notation (`test.event`), one line per event:
// a tool for comparing with the suite's expected events.
//   node --conditions=source scripts/events.ts [file]

import { readFileSync } from "node:fs"
import { eventLines } from "../test/scanner/event-text.ts"

console.log(eventLines(readFileSync(process.argv[2] ?? 0, "utf8")).join("\n"))
