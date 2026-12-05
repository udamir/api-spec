// The Redocly corpus differential per preset (`scripts/redocly-e2e.ts` over `test-support/redocly-differential.ts`,
// FAST_LINT_FULL=1; skipped without Redocly CLI 2.87.0 or the corpus): `minimal`, `recommended`, `recommended-strict`,
// `all` and `spec` on the corpus documents (OpenAPI 2.0, 3.x, AsyncAPI 2 and 3, the Box and Twilio splits) and
// Redocly's e2e lint documents, compared with Redocly by rule, severity, file, pointer and message. Every difference
// must have an explanation (`test-support/redocly-differential-known.ts`). Each preset runs in a process of its own.

import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { corpusFiles, PRESETS, REDOCLY } from "../../../test-support/redocly-differential.ts"

const FULL = process.env["FAST_LINT_FULL"] === "1"
const SCRIPT = join(import.meta.dirname, "../../../scripts/redocly-e2e.ts")

describe.skipIf(!FULL || !existsSync(REDOCLY) || corpusFiles().length === 0)(
  "Redocly CLI 2.87.0 presets on the corpus and its e2e documents",
  () => {
    for (const preset of PRESETS)
      it(preset, { timeout: 3_600_000 }, () => {
        const run = spawnSync(process.execPath, ["--conditions=source", SCRIPT, preset], {
          encoding: "utf8",
          maxBuffer: 1 << 28,
        })
        const summary = /^preset .*$/m.exec(run.stdout)?.[0] ?? run.stderr
        console.log(summary)
        expect(run.status).toBe(0)
        expect(summary).toMatch(/, unexplained 0$/)
      })
  },
)
