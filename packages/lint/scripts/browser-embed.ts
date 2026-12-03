// Proof that `fast-lint/embed` runs in a browser: bundles the entry with the workspace's bundler (vite-plus, browser
// target, one file, any Node built-in import fails the build), loads the bundle in headless Chromium (Playwright;
// Playwright's Chromium, or the installed Google Chrome) and lints an OpenAPI 3.1 document with `spectral:oas`
// (the document-schema rule included), then compares the results with the same call in Node.
//
// Usage: pnpm build && node scripts/browser-embed.ts [--source]   (--source: bundle the TypeScript sources)

import { createServer } from "node:http"
import { builtinModules, createRequire } from "node:module"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { build } from "vite-plus"

const ROOT = resolve(import.meta.dirname, "..")
const source = process.argv.includes("--source")
const dir = mkdtempSync(join(tmpdir(), "fast-lint-browser-"))

const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1.0.0" },
  paths: {
    "/pets/{id}": {
      get: {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "a pet", content: { "application/json": { schema: { type: "object" } } } } },
      },
    },
  },
  components: { schemas: { Pet: { type: "object", properties: { name: { type: "string" } }, unknown: 1 } } },
  tags: [{ name: "pets", extra: true }],
}

const ENTRY = `import { lintDocument } from "fast-lint/embed"
export const run = async (data) => {
  const report = await lintDocument({ data }, { ruleset: "spectral:oas" })
  return report.results.map((r) => ({ code: r.code, pointer: r.pointer, message: r.message, severity: r.severity }))
}
`

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)])

/** Fails the build on any import of a Node built-in module. */
const noNodeBuiltins = {
  name: "no-node-builtins",
  enforce: "pre" as const,
  resolveId(id: string, importer: string | undefined): void {
    if (BUILTINS.has(id) || id.startsWith("node:"))
      throw new Error(`Node built-in '${id}' imported by ${importer ?? "the entry"}`)
  },
}

const bundle = async (): Promise<string> => {
  const entry = join(dir, "entry.mjs")
  writeFileSync(entry, ENTRY)
  await build({
    configFile: false,
    logLevel: "warn",
    root: ROOT,
    plugins: [noNodeBuiltins],
    resolve: {
      // `fast-lint/embed` as a dependent package resolves it (the workspace package, built or from source).
      alias: {
        "fast-lint/embed": join(ROOT, "packages/fast-lint", source ? "src/embedding.ts" : "dist/embedding.mjs"),
      },
      conditions: [...(source ? ["source"] : []), "browser", "module", "import", "default"],
    },
    build: {
      outDir: join(dir, "out"),
      emptyOutDir: true,
      target: "es2023",
      minify: true,
      lib: { entry, formats: ["es"], fileName: () => "embed.mjs" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  })
  return join(dir, "out", "embed.mjs")
}

/** Serves the bundle and a page that lints the document with it. */
const serve = (file: string): Promise<{ readonly url: string; readonly close: () => void }> =>
  new Promise((done) => {
    const page = `<!doctype html><script type="module">
      import { run } from "./embed.mjs"
      run(${JSON.stringify(DOCUMENT)}).then((r) => { window.results = r }, (e) => { window.failure = String(e && e.stack || e) })
    </script>`
    const server = createServer((request, response) => {
      const js = request.url === "/embed.mjs"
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

const inBrowser = async (file: string): Promise<unknown> => {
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

const inNode = async (file: string): Promise<unknown> => (await import(file)).run(DOCUMENT)

try {
  const file = await bundle()
  const size = statSync(file).size
  const gzip = gzipSync(readFileSync(file)).length
  const { results, browser } = (await inBrowser(file)) as { results: unknown[]; browser: string }
  const expected = await inNode(file)
  const same = JSON.stringify(results) === JSON.stringify(expected)
  console.log(`bundle: ${(size / 1024).toFixed(0)} KiB (${(gzip / 1024).toFixed(0)} KiB gzip), no Node built-ins`)
  console.log(`Chromium ${browser}: ${results.length} results, ${same ? "identical to Node" : "DIFFERENT from Node"}`)
  for (const result of results) console.log(`  ${JSON.stringify(result)}`)
  if (!same || results.length === 0) process.exitCode = 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
