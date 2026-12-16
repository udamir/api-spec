// The parts of `aspec lint migrate` on their own: rendering and paths.

import { parse } from "@api-spec/yaml"
import { describe, expect, it } from "vite-plus/test"
import { importEntry, relativePath } from "../../../src/config/migration/paths.ts"
import { renderConfig } from "../../../src/config/migration/render.ts"
import { toolOfImportName } from "../../../src/vendors/index.ts"

describe("renderConfig", () => {
  it("writes the header as a comment, then the lists in block style, quoting what YAML would read otherwise", () => {
    const text = renderConfig(
      {
        import: [".spectral.yaml", { file: "my rules.yaml", dialect: "vacuum" }, { file: "on", dialect: "x: y" }],
        ignoreFiles: ["1.0", "x: y", "trailing "],
      },
      ["header", "second line"],
    )
    expect(text).toBe(
      [
        "# header",
        "# second line",
        "",
        "import:",
        "  - .spectral.yaml",
        "  - file: my rules.yaml",
        "    dialect: vacuum",
        '  - file: "on"',
        '    dialect: "x: y"',
        "ignoreFiles:",
        '  - "1.0"',
        '  - "x: y"',
        '  - "trailing "',
        "",
      ].join("\n"),
    )
    expect(parse(text)).toEqual({
      import: [".spectral.yaml", { file: "my rules.yaml", dialect: "vacuum" }, { file: "on", dialect: "x: y" }],
      ignoreFiles: ["1.0", "x: y", "trailing "],
    })
  })
})

describe("paths", () => {
  it("writes files relative to the configuration, URLs as they are, and import entries by name or with a dialect", () => {
    expect(relativePath("/p", "/p/a/b.yaml")).toBe("a/b.yaml")
    expect(relativePath("/p", "https://x.test/r.yaml")).toBe("https://x.test/r.yaml")
    expect(importEntry({ file: "/p/redocly.yaml", dialect: "redocly" }, "/p", toolOfImportName)).toBe("redocly.yaml")
    expect(importEntry({ file: "/p/r.yaml", dialect: "vacuum" }, "/p", toolOfImportName)).toEqual({
      file: "r.yaml",
      dialect: "vacuum",
    })
  })
})
