// Smoke test of `@api-spec/jv/examples` as a viewer uses it: bundles the entry for the browser with the workspace's
// bundler (one file, any Node built-in import fails the build), loads the bundle in headless Chromium (Playwright's
// Chromium, or the installed Google Chrome), validates the examples of an OpenAPI 3.1 document with each semantics
// (the built-in site table, `validateSite`) and one example with `validateExample`, and compares the results with
// the same calls in Node. `@api-spec/jv` has no dependency on the linter: the bundle holds no lint package.
//
// Usage: pnpm --filter @api-spec/jv build && node scripts/browser-examples.ts [--source]   (--source: the TypeScript)

import { createServer } from "node:http"
import { builtinModules, createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { build } from "vite-plus"

const JV = resolve(import.meta.dirname, "../../jv")
const source = process.argv.includes("--source")
const dir = mkdtempSync(join(tmpdir(), "aspec-jv-examples-browser-"))

const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1.0.0" },
  paths: {
    "/pets": {
      post: {
        requestBody: {
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Pet" },
              examples: { ok: { value: { name: "Rex" } }, bad: { value: { id: 1, name: 2, extra: true } } },
            },
          },
        },
        responses: {
          200: {
            description: "the pet",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: { name: "x" } } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Pet: {
        type: "object",
        required: ["id", "name"],
        properties: {
          id: { type: "integer", readOnly: true },
          name: { type: "string" },
          kind: { enum: ["dog", "cat"] },
        },
        examples: [{ id: 1, name: "a", kind: "cow" }],
      },
    },
  },
}

const ENTRY = `import { exampleSites, exampleValidator, validateExample } from "@api-spec/jv/examples"
export const run = (root) => {
  const out = {}
  for (const semantics of ["spectral", "native", "redocly"]) {
    const validator = exampleValidator(root, { semantics, version: "oas3_1" })
    out[semantics] = exampleSites(root, "oas3_1").flatMap((site) =>
      validator.validateSite(site.kind, site.value, site.at, site.scope))
  }
  out.one = validateExample(root, "/components/schemas/Pet", { name: 1 }, { semantics: "native", version: "oas3_1", at: ["x"] })
  return out
}
`

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)])

/** Fails the build on any import of a Node built-in module or of a package of the linter. */
const standalone = {
  name: "standalone-examples",
  enforce: "pre" as const,
  resolveId(id: string, importer: string | undefined): void {
    if (BUILTINS.has(id) || id.startsWith("node:"))
      throw new Error(`Node built-in '${id}' imported by ${importer ?? "the entry"}`)
    if (id.startsWith("@api-spec/lint"))
      throw new Error(`linter package '${id}' imported by ${importer ?? "the entry"}`)
  },
}

const bundle = async (): Promise<string> => {
  const entry = join(dir, "entry.mjs")
  writeFileSync(entry, ENTRY)
  await build({
    configFile: false,
    logLevel: "warn",
    root: JV,
    plugins: [standalone],
    resolve: {
      alias: { "@api-spec/jv/examples": join(JV, source ? "src/examples.ts" : "dist/examples.mjs") },
      conditions: [...(source ? ["source"] : []), "browser", "module", "import", "default"],
    },
    build: {
      outDir: join(dir, "out"),
      emptyOutDir: true,
      target: "es2023",
      minify: true,
      lib: { entry, formats: ["es"], fileName: () => "examples.mjs" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  })
  return join(dir, "out", "examples.mjs")
}

/** Serves the bundle and a page that validates the document's examples with it. */
const serve = (file: string): Promise<{ readonly url: string; readonly close: () => void }> =>
  new Promise((done) => {
    const page = `<!doctype html><script type="module">
      import { run } from "./examples.mjs"
      try { window.results = run(${JSON.stringify(DOCUMENT)}) } catch (e) { window.failure = String(e && e.stack || e) }
    </script>`
    const server = createServer((request, response) => {
      const js = request.url === "/examples.mjs"
      response.writeHead(200, { "content-type": js ? "text/javascript" : "text/html" })
      response.end(js ? readFileSync(file) : page)
    })
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      const port = typeof address === "object" && address !== null ? address.port : 0
      done({ url: `http://127.0.0.1:${port}/`, close: () => server.close() })
    })
  })

const launch = async () => {
  const { chromium } = createRequire(import.meta.url)("playwright")
  try {
    return await chromium.launch()
  } catch {
    return await chromium.launch({ channel: "chrome" })
  }
}

const inBrowser = async (file: string): Promise<{ results: Record<string, unknown[]>; browser: string }> => {
  const { url, close } = await serve(file)
  const browser = await launch()
  try {
    const page = await browser.newPage()
    const errors: string[] = []
    page.on("pageerror", (error: Error) => errors.push(error.message))
    await page.goto(url)
    await page.waitForFunction("window.results !== undefined || window.failure !== undefined", null, {
      timeout: 60_000,
    })
    const failure = await page.evaluate("window.failure")
    if (failure !== undefined || errors.length > 0) throw new Error(`in the browser: ${failure ?? errors.join("; ")}`)
    return { results: await page.evaluate("window.results"), browser: browser.version() }
  } finally {
    await browser.close()
    close()
  }
}

try {
  const file = await bundle()
  const size = statSync(file).size
  const gzip = gzipSync(readFileSync(file)).length
  const { results, browser } = await inBrowser(file)
  const expected = (await import(file)).run(DOCUMENT)
  const same = JSON.stringify(results) === JSON.stringify(expected)
  console.log(
    `bundle: ${(size / 1024).toFixed(0)} KiB (${(gzip / 1024).toFixed(0)} KiB gzip), no Node built-ins, no linter`,
  )
  console.log(`Chromium ${browser}: ${same ? "identical to Node" : "DIFFERENT from Node"}`)
  for (const [name, list] of Object.entries(results)) {
    console.log(`  ${name}: ${list.length} results`)
    for (const result of list) console.log(`    ${JSON.stringify(result)}`)
  }
  if (!same || Object.values(results).some((list) => list.length === 0)) process.exitCode = 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
