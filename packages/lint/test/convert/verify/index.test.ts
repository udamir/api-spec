import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import type { ConvertResult } from "../../../src/convert/types.ts"
import { verify } from "../../../src/convert/verify/index.ts"

const DIR = join(import.meta.dirname, "..", "fixtures", "verify")

const NATIVE = [
  "rules:",
  "  title-absent:",
  "    paths:",
  "      openapi:",
  "        /info: {}",
  "    then:",
  "      field: title",
  "      falsy: true",
  "  title-checks:",
  "    paths:",
  "      openapi:",
  "        /info: {}",
  "    then:",
  "      - field: title",
  "        falsy: true",
  "      - field: title",
  "        maxLength: 2",
  "  version-absent:",
  "    paths:",
  "      openapi:",
  "        /info: {}",
  "    then:",
  "      field: version",
  "      falsy: true",
  "",
].join("\n")

const result: ConvertResult = {
  cwd: DIR,
  inputs: [
    { file: ".spectral.yaml", tool: "spectral" },
    { file: "eslint.config.mjs", tool: "graphql-eslint" },
  ],
  config: {},
  text: NATIVE,
  entries: [
    {
      file: ".spectral.yaml",
      tool: "spectral",
      id: "has-contact",
      outcome: "declarative",
      target: ["title-absent", "title-checks"],
    },
    { file: ".spectral.yaml", tool: "spectral", id: "gone", outcome: "unconvertible", reason: "custom-function" },
    { file: ".spectral.yaml", tool: "spectral", id: "kept", outcome: "imported", target: ["kept"] },
    { file: "eslint.config.mjs", tool: "graphql-eslint", id: "x", outcome: "catalog", target: ["description-present"] },
  ],
  totals: { rules: 4, catalog: 1, declarative: 1, approximate: 0, imported: 1, unconvertible: 1 },
}

describe("verify", () => {
  it("compares the tool's and the native results per converted rule", async () => {
    const verification = await verify(result, { documents: ["openapi.yaml"] })
    expect(verification).toEqual({
      documents: 1,
      rules: [
        {
          tool: "spectral",
          id: "has-contact",
          target: ["title-absent", "title-checks"],
          both: 0,
          onlyVendor: [expect.objectContaining({ code: "has-contact", file: "openapi.yaml", pointer: "/info" })],
          onlyNative: [
            expect.objectContaining({ code: "title-absent", file: "openapi.yaml", pointer: "/info/title" }),
            expect.objectContaining({ code: "title-checks", pointer: "/info/title" }),
            expect.objectContaining({ code: "title-checks", pointer: "/info/title" }),
          ],
        },
      ],
      unmatched: [expect.objectContaining({ code: "version-absent", pointer: "/info/version" })],
      duplicated: [],
      skipped: ["eslint.config.mjs"],
    })
  })

  it("compares by place, reading through the given file access: a missing member is the parent for the tool, the member for the native rules", async () => {
    const both: ConvertResult = {
      ...result,
      text: `extends:\n  - ./shared-lint.yaml\n${NATIVE.replace("field: title", "field: contact").replace("falsy: true", "truthy: true")}`,
    }
    const read: string[] = []
    const verification = await verify(both, {
      cwd: DIR,
      documents: [join(DIR, "openapi.yaml"), "pets.proto", "schema.graphql"],
      io: {
        readFile: (file) => {
          read.push(file)
          return readFile(file, "utf8")
        },
      },
    })
    expect(verification.documents).toBe(3)
    expect(verification.rules[0]).toMatchObject({
      both: 0,
      onlyVendor: [expect.objectContaining({ pointer: "/info" })],
    })
    expect(verification.rules[0]?.onlyNative.map((found) => found.pointer)).toEqual([
      "/info/contact",
      "/info/title",
      "/info/title",
    ])
    expect(read).toContain(join(DIR, "openapi.yaml"))
    expect(read).toContain(join(DIR, "shared-lint.yaml"))
    expect(read).not.toContain(join(DIR, "pets.proto"))
  })
})
