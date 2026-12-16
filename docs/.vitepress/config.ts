import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { slug } from "github-slugger"
import { defineConfig, type DefaultTheme } from "vitepress"

interface RuleEntry {
  readonly id: string
  readonly families: readonly string[]
}

interface RulesData {
  readonly families: readonly string[]
  readonly rules: readonly RuleEntry[]
}

/** The rule catalog as `scripts/sync.ts` wrote it. */
const rulesData = (): RulesData =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "generated/rules.json"), "utf8")) as RulesData

const rulesSidebar = (): DefaultTheme.SidebarItem[] => {
  const { families, rules } = rulesData()
  return families.map((family) => ({
    text: family,
    collapsed: true,
    items: rules
      .filter((rule) => rule.families.includes(family))
      .map((rule) => ({ text: rule.id, link: `/lint/rules/${rule.id}` })),
  }))
}

const guide: DefaultTheme.SidebarItem[] = [
  {
    text: "Guide",
    items: [
      { text: "Getting started", link: "/guide/getting-started" },
      { text: "Install", link: "/guide/install" },
    ],
  },
]

const cli: DefaultTheme.SidebarItem[] = [
  {
    text: "aspec",
    items: [
      { text: "Overview", link: "/cli/" },
      { text: "The contract tree", link: "/cli/tree" },
      { text: "Importing a contract", link: "/cli/init" },
      { text: "Migrations", link: "/cli/migrations" },
      { text: "Merging and rebasing", link: "/cli/merging" },
      { text: "Checks, reports and CI", link: "/cli/reports" },
      { text: "aspec lint", link: "/cli/lint" },
    ],
  },
  {
    text: "Reference",
    items: [
      { text: "Commands", link: "/cli/commands" },
      { text: "Finding rules", link: "/cli/findings" },
    ],
  },
]

const lint: DefaultTheme.SidebarItem[] = [
  {
    text: "aspec lint",
    items: [
      { text: "Overview", link: "/lint/" },
      { text: "Configuration", link: "/lint/configuration" },
      { text: "Presets", link: "/lint/presets" },
      { text: "Vendor tools", link: "/lint/vendor-tools" },
      { text: "Embedding", link: "/lint/embedding" },
      { text: "Reporters", link: "/lint/reference/formats" },
      { text: "Demo", link: "/demo" },
    ],
  },
  {
    text: "Migrating",
    collapsed: false,
    items: [
      { text: "Overview", link: "/lint/migration/" },
      { text: "From Spectral", link: "/lint/migration/from-spectral" },
      { text: "From Redocly CLI", link: "/lint/migration/from-redocly" },
      { text: "From vacuum", link: "/lint/migration/from-vacuum" },
      { text: "aspec lint convert", link: "/lint/migration/convert" },
    ],
  },
  {
    text: "API reference",
    collapsed: false,
    items: [
      { text: "Overview", link: "/lint/reference/" },
      { text: "Library and embed", link: "/lint/reference/library" },
      { text: "Rules in code", link: "/lint/reference/rule" },
      { text: "Kinds", link: "/lint/reference/kinds" },
      { text: "Output formats", link: "/lint/reference/formats" },
      { text: "Converter", link: "/lint/reference/convert" },
      { text: "Stability", link: "/lint/reference/stability" },
    ],
  },
  {
    text: "Rules",
    items: [
      { text: "By API type", link: "/lint/rules/" },
      { text: "By category", link: "/lint/rules/by-category" },
    ],
  },
]

export default defineConfig({
  title: "api-spec",
  description: "aspec: OpenAPI contracts as versioned source trees, and a linter for OpenAPI, AsyncAPI, Arazzo, GraphQL and protobuf",
  srcDir: "src",
  head: [["link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }]],
  cleanUrls: true,
  lastUpdated: false,
  markdown: { anchor: { slugify: (text: string) => slug(text) } },
  vite: {
    resolve: { conditions: ["source"] },
    // The demo's chunk (editor and linter) and the AsyncAPI schemas load only on the demo page.
    build: { chunkSizeWarningLimit: 1500 },
  },
  themeConfig: {
    search: { provider: "local" },
    nav: [
      { text: "Guide", link: "/guide/getting-started", activeMatch: "^/guide/" },
      { text: "CLI", link: "/cli/", activeMatch: "^/cli/" },
      { text: "Lint", link: "/lint/", activeMatch: "^/lint/" },
      { text: "jv", link: "/jv/", activeMatch: "^/jv/" },
      { text: "yaml", link: "/yaml/", activeMatch: "^/yaml/" },
      { text: "Demo", link: "/demo" },
      {
        text: "More",
        items: [
          { text: "Changelog", link: "/changelog" },
          { text: "Performance", link: "/performance" },
        ],
      },
    ],
    sidebar: {
      "/guide/": guide,
      "/cli/": cli,
      "/lint/rules/": [...lint, ...rulesSidebar()],
      "/lint/": lint,
      "/jv/": [
        {
          text: "jv",
          items: [
            { text: "Reference", link: "/jv/" },
            { text: "Using jv", link: "/jv/guide" },
          ],
        },
      ],
      "/yaml/": [
        {
          text: "yaml",
          items: [
            { text: "Reference", link: "/yaml/" },
            { text: "Using yaml", link: "/yaml/guide" },
          ],
        },
      ],
    },
    outline: { level: [2, 3] },
    socialLinks: [{ icon: "github", link: "https://github.com/udamir/api-spec" }],
  },
})
