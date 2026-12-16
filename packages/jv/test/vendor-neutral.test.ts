// Guard: the validator's source is generic. Every engine-specific behaviour is a parameter, and only the two presets
// modules (the core presets and the example presets) may name the tools whose behaviour a preset matches. Any other
// file of `src` (code, comments, data) that names one fails this test with its file and line.

import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vite-plus/test"

const SRC = join(import.meta.dirname, "../src")

/** The modules allowed to name the tools: the presets. */
const PRESETS = new Set(["presets.ts", "examples/presets.ts"])

/** The names of the tools (case-insensitive): `ajv` also covers `better-ajv-errors`, `ajv-formats` and `ajv-errors`. */
const NAMES = /spectral|redocly|ajv|vacuum|stoplight/i

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
  )

describe("vendor-neutral source", () => {
  it("names no tool outside the presets modules", () => {
    const found: string[] = []
    for (const file of files(SRC)) {
      const name = relative(SRC, file).split("\\").join("/")
      if (PRESETS.has(name)) continue
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, index) => {
          if (NAMES.test(line)) found.push(`src/${name}:${index + 1}: ${line.trim()}`)
        })
    }
    expect(found).toEqual([])
  })

  it("keeps the presets modules", () => {
    const names = new Set(files(SRC).map((file) => relative(SRC, file).split("\\").join("/")))
    expect([...PRESETS].filter((name) => !names.has(name))).toEqual([])
  })
})
