// Hand-written result sets for the differential tests: every severity, sources of every kind, characters that need
// escaping in XML, HTML, Markdown, TeamCity and workflow commands, unicode, long and multi-line messages.

import type { JsonPath, LintResult, SeverityNumber } from "../../src/core/index.ts"

import type { RuleMeta } from "../../src/report/types.ts"

const CWD = process.cwd()

interface Spec {
  code?: string
  message?: string
  path?: JsonPath
  severity?: SeverityNumber
  source?: string | undefined
  range?: [number, number, number, number]
  documentationUrl?: string
}

export const result = (spec: Spec = {}): LintResult => {
  const [sl, sc, el, ec] = spec.range ?? [3, 4, 3, 12]
  const out: LintResult = {
    code: spec.code ?? "info-contact",
    message: spec.message ?? 'Info object must have "contact" object.',
    path: spec.path ?? ["info"],
    severity: spec.severity ?? 1,
    ...("source" in spec ? (spec.source === undefined ? {} : { source: spec.source }) : { source: `${CWD}/api.yaml` }),
    range: { start: { line: sl, character: sc }, end: { line: el, character: ec } },
    ...(spec.documentationUrl === undefined ? {} : { documentationUrl: spec.documentationUrl }),
  }
  return out
}

const LONG =
  "This description is deliberately long so that terminal formats have to wrap it across several lines; ".repeat(4)

export const CASES: Record<string, readonly LintResult[]> = {
  "no results": [],
  "one warning": [result()],
  "every severity": ([0, 1, 2, 3] as const).map((severity, i) =>
    result({ severity, code: `rule-${severity}`, range: [i * 10, i, i * 10 + 2, i + 5] }),
  ),
  "two of each severity": ([0, 1, 2, 3, 3, 2, 1, 0] as const).map((severity, i) =>
    result({ severity, code: `rule-${i % 3}`, range: [i, 0, i, 1] }),
  ),
  "without source": [result({ source: undefined }), result({ source: undefined, severity: 0 })],
  "mixed sources": [
    result({ source: undefined, severity: 0, code: "parser" }),
    result({ source: `${CWD}/b.json`, code: "oas3-schema", severity: 0 }),
    result({ source: "relative/api.yaml", severity: 2 }),
    result({ source: `${CWD}/a.yaml` }),
    result({ source: `${CWD}/sub/dir/c.yml`, severity: 3 }),
    result({ source: `${CWD}/b.json`, code: "info-description", severity: 1 }),
    result({ source: "/elsewhere/x.yaml" }),
    result({ source: "../up/y.yaml" }),
    result({ source: "./dot/z.yaml" }),
    result({ source: "https://example.com/specs/api.yaml" }),
    result({ source: "HTTPS://Example.com" }),
    result({ source: "file:///tmp/f.json" }),
    result({ source: "C:\\work\\api.yaml" }),
    result({ source: "42" }),
    result({ source: "7" }),
    result({ source: "" }),
    result({ source: `${CWD}/no-extension` }),
    result({ source: `${CWD}/.hidden` }),
    result({ source: `${CWD}/archive.tar.gz` }),
    result({ source: `${CWD}/odd.constructor` }),
    result({ source: `${CWD}/odd.__proto__` }),
    result({ source: `${CWD}/trailing/` }),
  ],
  "special characters": [
    result({ message: `<tag attr="v" other='w'> & ]]> and ]]> again`, code: "x<y>&z" }),
    result({ message: "pipes | quotes ' brackets [x] and \u0085 \u2028 \u2029 line\nbreak\r\nCRLF", severity: 0 }),
    result({ message: "markdown *bold* #h /slash (p) [b] <a> _u_ `code`", path: ["paths", "/pets/{id}", "get"] }),
    result({ message: "workflow :: commands, with % and %0A and a=b,c=d", code: "gha::code,x" }),
    result({ message: "controls \u0001 \u001F \u007F and astral \u{1D11E} and lone \uD800 surrogate", severity: 2 }),
    result({
      message: "ansi \u001B[31mred\u001B[39m text \u001B]8;;https://x.y\u0007link\u001B]8;;\u0007",
      severity: 3,
    }),
    result({ message: "digits 12  34 and 5 6 in a message", path: ["a b", "200", 0] }),
    result({ message: "tabs\tand\ttrailing spaces   ", path: [] }),
    result({ message: "", code: "" }),
  ],
  unicode: [
    result({ message: "Café naïve résumé — “quotes” ‘single’ … ellipsis", source: `${CWD}/ü/ñ.yaml` }),
    result({ message: "中文消息：参数缺少描述。日本語のメッセージ。한국어 메시지", severity: 0 }),
    result({ message: "emoji 👍 🎉 👨‍👩‍👧 🇩🇪 ❤️ ☝🏽 #️⃣ and newer 🫠 🪿", severity: 2 }),
    result({ message: "combining e\u0301 and decomposed A\u030A, RTL שלום مرحبا", severity: 3 }),
    result({ message: "fullwidth ＡＢＣ and halfwidth ｱｲｳ", path: ["ключ", "値", "😀"] }),
  ],
  "long messages": [
    result({ message: LONG, severity: 0 }),
    result({ message: `${"x".repeat(150)} unbroken`, code: "a-very-long-rule-code-that-does-not-fit-in-its-column" }),
    result({
      message: `line one\nline two\n\nline four ${LONG}`,
      path: ["paths", "/a/very/long/path/that/keeps/going", "get", "responses", "200", "content", "application/json"],
    }),
  ],
  paths: [
    result({ path: [] }),
    result({ path: ["paths", "/pets", "get", "responses", "200"] }),
    result({ path: ["components", "schemas", "a~b", "c/d", "~1x", "~0y", "", " "] }),
    result({ path: ["x", 0, 12, "1.5", "-3", "Infinity", "NaN", "1e3"] }),
    result({ path: ["%41", "a b", "é", "\u{1F600}", "\u2013dash", "#hash", "?q", "&amp;"] }),
  ],
  "documentation urls": [
    result({ documentationUrl: "https://example.com/rules#info-contact" }),
    result({ code: "operation-tags", documentationUrl: "https://example.com/a?b=c&d='e'", severity: 0 }),
    result({ code: "unknown-rule" }),
    result({ code: "described", severity: 2 }),
  ],
  ranges: [
    result({ range: [0, 0, 0, 0] }),
    result({ range: [0, 0, 0, 0], message: "0:0" }),
    result({ range: [123456, 7890, 123457, 1] }),
    result({ range: [9, 99, 9, 99] }),
  ],
  "sort within a source": [
    result({ range: [30, 0, 30, 1], code: "c" }),
    result({ range: [10, 0, 10, 1], code: "a" }),
    result({ range: [20, 0, 20, 1], code: "b" }),
    result({ range: [10, 5, 10, 6], code: "a2" }),
  ],
}

/** Rules as a ruleset would describe them: with and without descriptions and documentation URLs. */
export const RULES: readonly RuleMeta[] = [
  {
    name: "info-contact",
    description: 'Info object must have "contact" object.',
    documentationUrl: "https://example.com/info-contact",
  },
  {
    name: "operation-tags",
    description: 'Operation must have non-empty "tags" array.',
    rulesetDocumentationUrl: "https://example.com/ruleset",
  },
  { name: "described", rulesetDocumentationUrl: "https://example.com/ruleset" },
  { name: "oas3-schema", description: "Validate structure of OpenAPI v3 specification." },
  { name: "rule-0", documentationUrl: "https://example.com/r0" },
  { name: "rule-2" },
]
