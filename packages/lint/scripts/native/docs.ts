// The rule documentation `docs/rules/`: one page per rule of the native catalog (`<id>.md`: what it checks, where it
// runs, its presets, default severity, options and examples) and the index `README.md` (the presets, then the rules
// by category). Generated from the catalog's page data, so a page changes only with its rule.
//
//   node --conditions=source scripts/native/docs.ts           write the pages (removes pages of rules that left)
//   node --conditions=source scripts/native/docs.ts --check   exit 1 when a page differs from what the catalog gives

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import {
  defaultSeverity,
  loadNativeCatalog,
  PRESET_NAMES,
  PRESET_PREFIX,
  ruleDocs,
  type RuleDoc,
  type RuleExample,
  type RuleOptionDoc,
} from "../../src/native/index.ts"

export const DOCS_DIR = resolve(import.meta.dirname, "../../docs/rules")

const PRESETS: Readonly<Record<(typeof PRESET_NAMES)[number], string>> = {
  spec: "the rules of what the specification requires and of references that resolve",
  recommended: "the rules a well-described API passes; the default without configuration",
  all: "every rule outside the opt-in packs",
  security: "the opt-in pack of security rules",
}

const CATEGORIES: readonly (readonly [string, string])[] = [
  ["spec", "Specification"],
  ["refs", "References"],
  ["docs", "Documentation"],
  ["naming", "Naming"],
  ["design", "Design"],
  ["security", "Security"],
]

const FAMILY_NAMES: Readonly<Record<string, string>> = {
  openapi: "OpenAPI",
  asyncapi: "AsyncAPI",
  arazzo: "Arazzo",
  graphapi: "GraphQL",
  protoapi: "protobuf",
}

const code = (text: string): string => `\`${text}\``
const cell = (text: string): string => text.replaceAll("|", "\\|")
const value = (item: unknown): string => code(JSON.stringify(item))
const familyNames = (doc: RuleDoc): string => doc.families.map((family) => FAMILY_NAMES[family] ?? family).join(", ")
const presetNames = (doc: RuleDoc): string =>
  doc.presets.length === 0 ? "none" : doc.presets.map((preset) => code(`${PRESET_PREFIX}${preset}`)).join(", ")

const fenceOf = (example: RuleExample): string => {
  if (example.family === "graphapi") return "graphql"
  if (example.family === "protoapi") return "protobuf"
  return example.document.trimStart().startsWith("{") ? "json" : "yaml"
}

const optionsSection = (options: readonly RuleOptionDoc[]): string[] => {
  if (options.length === 0) return ["## Options", "", "None."]
  return [
    "## Options",
    "",
    "| Option | Type | Default | Values | What it changes |",
    "| --- | --- | --- | --- | --- |",
    ...options.map(
      (option) =>
        `| ${code(option.name)} | ${option.type} | ${value(option.default)} | ${
          option.values === undefined ? "any" : option.values.map(code).join(", ")
        } | ${cell(option.summary)} |`,
    ),
  ]
}

const exampleSection = (example: RuleExample): string[] => [
  `### ${example.kind === "invalid" ? "Reported" : "Passes"} (${FAMILY_NAMES[example.family ?? ""] ?? example.family})`,
  "",
  ...(example.options === undefined ? [] : [`With the options ${value(example.options)}:`, ""]),
  "```" + fenceOf(example),
  example.document.trimEnd(),
  "```",
  ...(example.messages === undefined || example.messages.length === 0
    ? []
    : ["", "Messages:", "", ...example.messages.map((message) => `- ${message}`)]),
]

/** The page of one rule. */
export const rulePage = (doc: RuleDoc, severity: string): string =>
  [
    `# ${doc.id}`,
    "",
    `${doc.summary}.`,
    "",
    "| | |",
    "| --- | --- |",
    `| Category | ${doc.category} |`,
    ...(doc.pack === undefined ? [] : [`| Pack | ${doc.pack} |`]),
    `| API types | ${familyNames(doc)} |`,
    `| Versions | ${doc.versions.map(code).join(", ")} |`,
    `| Presets | ${presetNames(doc)} |`,
    `| Default severity | ${severity} |`,
    "",
    ...optionsSection(doc.options),
    "",
    "## Examples",
    "",
    ...(doc.examples.length === 0 ? ["None."] : doc.examples.flatMap((example) => [...exampleSection(example), ""])),
    "",
  ]
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")

/** The index: the presets with their rule counts, then the rules by category. */
export const indexPage = (docs: readonly RuleDoc[]): string => {
  const presets = PRESET_NAMES.map(
    (preset) =>
      `- ${code(`${PRESET_PREFIX}${preset}`)}: ${PRESETS[preset]} (${
        docs.filter((doc) => doc.presets.includes(preset)).length
      } rules).`,
  )
  const categories = CATEGORIES.flatMap(([category, title]) => {
    const rules = docs.filter((doc) => doc.category === category)
    if (rules.length === 0) return []
    return [
      `## ${title}`,
      "",
      "| Rule | What it checks | API types | Presets |",
      "| --- | --- | --- | --- |",
      ...rules.map(
        (doc) => `| [${doc.id}](${doc.id}.md) | ${cell(doc.summary)} | ${familyNames(doc)} | ${presetNames(doc)} |`,
      ),
      "",
    ]
  })
  return [
    "# Rules",
    "",
    `The ${docs.length} built-in rules of aspec lint, one page each. Presets:`,
    "",
    ...presets,
    "",
    ...categories,
  ].join("\n")
}

/** Every page by file name: the index and one page per rule. */
export const rulePages = async (): Promise<Map<string, string>> => {
  const catalog = await loadNativeCatalog()
  const docs = ruleDocs(catalog)
  const pages = new Map<string, string>([["README.md", indexPage(docs)]])
  for (const doc of docs) {
    const [spec] = catalog.byId(doc.id)
    pages.set(`${doc.id}.md`, rulePage(doc, spec === undefined ? "warn" : defaultSeverity(spec)))
  }
  return pages
}

/** The file names that differ from the generated pages: changed, missing or left over. */
export const stalePages = (pages: ReadonlyMap<string, string>, dir = DOCS_DIR): string[] => {
  const present = readdirSafe(dir)
  const changed = [...pages].filter(([name, text]) => !present.includes(name) || read(join(dir, name)) !== text)
  const extra = present.filter((name) => !pages.has(name))
  return [...changed.map(([name]) => name), ...extra].sort()
}

const readdirSafe = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

const read = (file: string): string => readFileSync(file, "utf8")

const main = async (): Promise<void> => {
  const pages = await rulePages()
  if (process.argv.includes("--check")) {
    const stale = stalePages(pages)
    if (stale.length === 0) return console.log(`docs/rules: ${pages.size} pages up to date`)
    console.error(`docs/rules is out of date (run pnpm docs:rules): ${stale.join(", ")}`)
    process.exitCode = 1
    return
  }
  mkdirSync(DOCS_DIR, { recursive: true })
  for (const name of readdirSafe(DOCS_DIR)) if (!pages.has(name)) rmSync(join(DOCS_DIR, name))
  for (const [name, text] of pages) writeFileSync(join(DOCS_DIR, name), text)
  console.log(`docs/rules: ${pages.size} pages written`)
}

if (import.meta.filename === process.argv[1]) await main()
