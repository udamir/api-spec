// Writes the generated pages of the portal from their single sources: the package READMEs and CHANGELOGs, the
// linter's reference, migration and rule pages (`packages/lint/docs`, the rules generated from the catalog by
// `pnpm docs:rules`), the help texts of the `aspec` command and its finding rules (`aspec rules`). Relative links of a
// synced page point to the page it was synced to, or to the repository on GitHub. Every generated file is listed in
// `docs/.gitignore`; hand-written pages are never touched.
//
//   node --conditions=source scripts/sync.ts

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, posix, relative, resolve } from "node:path"
import { run } from "../../packages/cli/src/cli/index.ts"

const DOCS = resolve(import.meta.dirname, "..")
const ROOT = resolve(DOCS, "..")
const SRC = join(DOCS, "src")
const GENERATED = join(DOCS, ".vitepress", "generated")
const GITHUB = "https://github.com/udamir/api-spec"

/** The generated paths (relative to `src/`), removed before every sync. */
const OUTPUTS = [
  "cli/index.md",
  "cli/lint.md",
  "cli/commands.md",
  "cli/findings.md",
  "lint/index.md",
  "lint/configuration.md",
  "lint/reference",
  "lint/migration",
  "lint/rules",
  "lint/presets-list.md",
  "jv/index.md",
  "yaml/index.md",
  "changelog.md",
  "performance.md",
]

const read = (path: string): string => readFileSync(join(ROOT, path), "utf8")

/**
 * Text Vue would read as markup outside code (`<tag>` placeholders, `{{`) escaped: the sources are Markdown for
 * GitHub, where such text is shown as written. Code spans and fenced blocks are left as they are.
 */
/** A code span with `{{`, which Vue would interpolate, as a `v-pre` element. */
const codeSpan = (span: string): string => {
  if (!span.includes("{{")) return span
  const content = span.replace(/^(`+) ?([\s\S]*?) ?\1$/, "$2")
  return `<code v-pre>${content.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll("|", "&#124;")}</code>`
}

const escapeProse = (text: string): string =>
  outsideFences(text, (prose) =>
    prose
      .split(/(`+[^`]*?`+)/)
      .map((part, index) =>
        index % 2 === 1 ? codeSpan(part) : part.replace(/<(?!!--)/g, "&lt;").replaceAll("{{", "&#123;&#123;"),
      )
      .join(""),
  )

const write = (page: string, text: string): void => {
  const file = join(SRC, page)
  mkdirSync(dirname(file), { recursive: true })
  const escaped = escapeProse(text)
  writeFileSync(file, escaped.endsWith("\n") ? escaped : `${escaped}\n`)
}

// --- Synced pages ----------------------------------------------------------------------------------------------------

/** Source file (repository path) to page (path under `src/`). */
const PAGES = new Map<string, string>([
  ["packages/cli/README.md", "cli/index.md"],
  ["packages/cli/src/lint-command/README.md", "cli/lint.md"],
  ["packages/lint/README.md", "lint/index.md"],
  ["packages/lint/docs/reference/aspec-lint-yaml.md", "lint/configuration.md"],
  ["packages/jv/README.md", "jv/index.md"],
  ["packages/yaml/README.md", "yaml/index.md"],
])
for (const name of ["README", "library", "rule", "kinds", "formats", "convert", "stability"])
  PAGES.set(`packages/lint/docs/reference/${name}.md`, `lint/reference/${name === "README" ? "index" : name}.md`)
for (const name of ["README", "from-spectral", "from-redocly", "from-vacuum", "convert"])
  PAGES.set(`packages/lint/docs/migration/${name}.md`, `lint/migration/${name === "README" ? "index" : name}.md`)
const RULES_DIR = "packages/lint/docs/rules"
const ruleFiles = readdirSync(join(ROOT, RULES_DIR))
  .filter((name) => name.endsWith(".md") && name !== "README.md")
  .sort()
for (const name of ruleFiles) PAGES.set(`${RULES_DIR}/${name}`, `lint/rules/${name}`)
PAGES.set(`${RULES_DIR}/README.md`, "lint/rules/by-category.md")

/** The site path of a page (`lint/rules/index.md` → `/lint/rules/`). */
const sitePath = (page: string): string => `/${page.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, "")}`

/** A relative link of `source` as a site path, or a GitHub URL for a file the portal does not hold. */
const rewriteLink = (source: string, target: string): string => {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("/")) return target
  const hash = target.indexOf("#")
  const path = hash === -1 ? target : target.slice(0, hash)
  const anchor = hash === -1 ? "" : target.slice(hash)
  const repoPath = posix.normalize(posix.join(posix.dirname(source), path))
  const page = PAGES.get(repoPath) ?? PAGES.get(posix.join(repoPath, "README.md"))
  if (page !== undefined) return `${sitePath(page)}${anchor}`
  const absolute = join(ROOT, repoPath)
  const kind = existsSync(absolute) && statSync(absolute).isDirectory() ? "tree" : "blob"
  return `${GITHUB}/${kind}/HEAD/${repoPath}${anchor}`
}

/** Applies `change` to the text outside fenced code blocks. */
const outsideFences = (text: string, change: (prose: string) => string): string =>
  text
    .split(/(^```[\s\S]*?^```$)/m)
    .map((part, index) => (index % 2 === 1 ? part : change(part)))
    .join("")

const rewriteLinks = (source: string, text: string): string =>
  outsideFences(text, (prose) =>
    prose.replace(/\]\(([^)\s]+)\)/g, (_, target: string) => `](${rewriteLink(source, target)})`),
  )

/** The text without the `## <title>` sections named. */
const withoutSections = (text: string, titles: readonly string[]): string =>
  text
    .split(/^(?=## )/m)
    .filter((section) => !titles.some((title) => section.startsWith(`## ${title}\n`)))
    .join("")
    .trimEnd()

const BENCH = /<!-- bench:summary:start -->([\s\S]*?)<!-- bench:summary:end -->/

/** The package's benchmark summary replaced by a link to the performance page. */
const withoutBenchmark = (text: string): string =>
  text.replace(/(## Benchmark\n)[\s\S]*?(?=^## |(?![\s\S]))/m, "$1\nMeasured results: [Performance](/performance).\n\n")

const header = (source: string): string => `<!-- Generated by docs/scripts/sync.ts from ${source}; edit the source. -->\n\n`

const syncPage = (source: string, page: string, transform: (text: string) => string = (text) => text): void =>
  write(page, header(source) + rewriteLinks(source, transform(read(source))))

// --- The aspec command -----------------------------------------------------------------------------------------------

/** Runs `aspec` in this process; its standard output. */
const aspec = async (...argv: string[]): Promise<string> => {
  let out = ""
  let err = ""
  const result = await run(argv, {
    cwd: ROOT,
    stdout: (text) => {
      out += text
    },
    stderr: (text) => {
      err += text
    },
    writeFile: async () => {},
  })
  if (result.exitCode !== 0) throw new Error(`aspec ${argv.join(" ")} exited ${result.exitCode}: ${err}`)
  return out
}

/** The subcommands a commander help text lists (without `help`). */
const subcommands = (help: string): string[] => {
  const section = /^Commands:\n([\s\S]*?)(?:\n\n|(?![\s\S]))/m.exec(help)?.[1] ?? ""
  return section
    .split("\n")
    .filter((line) => /^ {2}\S/.test(line))
    .map((line) => line.trim().split(/\s+/)[0] ?? "")
    .filter((name) => name !== "" && name !== "help")
}

/** The linter's subcommands (`aspec lint <subcommand>`), from the command's help. */
const LINT_SUBCOMMANDS = [["explain"], ["config", "print"], ["migrate"], ["convert"]]

const fence = (text: string): string => ["```text", text.trimEnd(), "```"].join("\n")

const helpSection = async (level: string, words: string[]): Promise<string[]> => {
  const help = await aspec(...words, "--help")
  const sections = [`${level} aspec ${words.join(" ")}`, "", fence(help), ""]
  if (words[0] === "lint" && words.length === 1)
    for (const sub of LINT_SUBCOMMANDS) sections.push(...(await helpSection(`${level}#`, ["lint", ...sub])))
  else for (const sub of subcommands(help)) sections.push(...(await helpSection(`${level}#`, [...words, sub])))
  return sections
}

const commandsPage = async (): Promise<string> => {
  const root = await aspec("--help")
  const lines = [
    "# Command reference",
    "",
    "Every command of `aspec` with its help text (`aspec <command> --help`). Guides: [the contract tree](/cli/tree), [importing a contract](/cli/init), [migrations](/cli/migrations), [merging and rebasing](/cli/merging), [checks, reports and CI](/cli/reports), [aspec lint](/cli/lint).",
    "",
    "## aspec",
    "",
    fence(root),
    "",
  ]
  for (const command of subcommands(root))
    lines.push(...(command === "lint" ? [`## aspec lint`, "", `See [aspec lint](/cli/lint).`, ""] : await helpSection("##", [command])))
  return lines.join("\n")
}

const LEVELS: Readonly<Record<string, string>> = { E: "error", W: "warning", I: "info" }

const findingsPage = async (): Promise<string> => {
  const listing = await aspec("rules")
  const [table = "", notice = ""] = listing.trimEnd().split("\n\n")
  const rows = table.split("\n").map((line) => line.split("\t"))
  const lines = [
    "# Finding rules",
    "",
    "Every finding of `aspec` has a stable rule id. `aspec rules` lists them, `aspec rules <id>` prints one, `aspec rules <family>` one family.",
    "",
    "| Rule | Name | Level | Fix |",
    "| --- | --- | --- | --- |",
    ...rows.map(([id = "", level = "", fix = "", title = ""]) => `| [${id}](#${id.toLowerCase()}) | ${title} | ${LEVELS[level] ?? level} | ${fix} |`),
    "",
  ]
  for (const [id = ""] of rows) {
    const text = await aspec("rules", id)
    const body = text.replace(notice, "").trimEnd().split("\n")
    const [heading = "", ...rest] = body
    const title = heading.replace(/^# \S+ /, "")
    lines.push(`## ${id}`, "", `\`${title}\``, ...rest.map((line) => line.replace(/^Messages:$/, "Messages:\n")), "")
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n")
}

// --- Rules ------------------------------------------------------------------------------------------------------------

export interface RuleEntry {
  readonly id: string
  readonly summary: string
  readonly category: string
  readonly families: readonly string[]
  readonly presets: readonly string[]
  readonly severity: string
}

const FAMILIES = ["OpenAPI", "AsyncAPI", "Arazzo", "GraphQL", "protobuf"]
const PRESETS = ["aspec:spec", "aspec:recommended", "aspec:all", "aspec:security"]

const field = (text: string, name: string): string => new RegExp(`^\\| ${name} \\| (.*) \\|$`, "m").exec(text)?.[1] ?? ""
const codes = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "")

const ruleEntries = (): RuleEntry[] =>
  ruleFiles.map((name) => {
    const text = read(`${RULES_DIR}/${name}`)
    return {
      id: name.replace(/\.md$/, ""),
      summary: (text.split("\n")[2] ?? "").replace(/\.$/, ""),
      category: field(text, "Category"),
      families: field(text, "API types").split(", "),
      presets: codes(field(text, "Presets")),
      severity: field(text, "Default severity"),
    }
  })

const cell = (text: string): string => text.replaceAll("|", "\\|")

/** The preset list of the rules index (`- `aspec:spec`: … (48 rules).`). */
const presetList = (): string => {
  const index = read(`${RULES_DIR}/README.md`)
  return index
    .split("\n")
    .filter((line) => /^- `aspec:/.test(line))
    .join("\n")
}

const rulesIndex = (rules: readonly RuleEntry[]): string => {
  const lines = [
    "# Rules",
    "",
    `The ${rules.length} built-in rules of aspec lint by API type, one page each; a rule that checks several API types is listed under each. The same rules by category: [by category](/lint/rules/by-category). Presets ([more](/lint/presets)):`,
    "",
    presetList(),
    "",
  ]
  for (const family of FAMILIES) {
    const selected = rules.filter((rule) => rule.families.includes(family))
    if (selected.length === 0) continue
    lines.push(
      `## ${family}`,
      "",
      "| Rule | What it checks | Category | Presets |",
      "| --- | --- | --- | --- |",
      ...selected.map(
        (rule) =>
          `| [${rule.id}](/lint/rules/${rule.id}) | ${cell(rule.summary)} | ${rule.category} | ${
            rule.presets.length === 0 ? "none" : rule.presets.map((preset) => `\`${preset}\``).join(", ")
          } |`,
      ),
      "",
    )
  }
  return lines.join("\n")
}

// --- Changelog and performance ---------------------------------------------------------------------------------------

const PACKAGES = [
  ["cli", "@api-spec/cli"],
  ["lint", "@api-spec/lint"],
  ["jv", "@api-spec/jv"],
  ["yaml", "@api-spec/yaml"],
] as const

const changelogPage = (): string => {
  const lines = ["# Changelog", "", "The four packages are released together with one version."]
  for (const [folder, name] of PACKAGES) {
    const source = `packages/${folder}/CHANGELOG.md`
    const body = read(source).replace(/^# .*\n/, "").replace(/^## /gm, "### ")
    lines.push("", `## ${name}`, "", rewriteLinks(source, body).trim())
  }
  return lines.join("\n")
}

const performancePage = (): string => {
  const lines = [
    "# Performance",
    "",
    "Benchmark summaries of the packages, as each package's benchmark project records them. Every case, method and result is in the package's benchmark report.",
  ]
  for (const [folder, name] of PACKAGES) {
    if (folder === "cli") continue
    const source = `packages/${folder}/README.md`
    const summary = BENCH.exec(read(source))?.[1]
    if (summary === undefined) continue
    lines.push(
      "",
      `## ${name}`,
      "",
      rewriteLinks(source, summary.trim()),
      "",
      `Report: [bench/README.md](${GITHUB}/blob/HEAD/packages/${folder}/bench/README.md).`,
    )
  }
  return lines.join("\n")
}

// --- Main -------------------------------------------------------------------------------------------------------------

for (const output of OUTPUTS) rmSync(join(SRC, output), { recursive: true, force: true })

for (const [source, page] of PAGES) {
  if (source === "packages/cli/src/lint-command/README.md") continue
  const benchmark = source.endsWith("/README.md") && source.split("/").length === 3
  syncPage(source, page, benchmark ? withoutBenchmark : undefined)
}

const lintHelp = await helpSection("###", ["lint"])
syncPage(
  "packages/cli/src/lint-command/README.md",
  "cli/lint.md",
  (text) => `${withoutSections(text, ["Modules", "Verification"])}\n\n## Help\n\n${lintHelp.join("\n")}`,
)
write("cli/commands.md", header("the help texts of aspec") + (await commandsPage()))
write("cli/findings.md", header("aspec rules") + (await findingsPage()))

const rules = ruleEntries()
write("lint/rules/index.md", header(`${RULES_DIR}/*.md`) + rulesIndex(rules))
write("lint/presets-list.md", presetList())
write("changelog.md", header("packages/*/CHANGELOG.md") + changelogPage())
write("performance.md", header("the benchmark summaries of packages/*/README.md") + performancePage())

mkdirSync(GENERATED, { recursive: true })
writeFileSync(join(GENERATED, "rules.json"), `${JSON.stringify({ families: FAMILIES, presets: PRESETS, rules }, null, 2)}\n`)

console.log(`synced ${PAGES.size + 6} pages into ${relative(ROOT, SRC)}`)
