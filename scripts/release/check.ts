// `pnpm release:check [--skip-verify]`: everything that must hold before the published packages go to npm.
//
//  1. the working tree is clean and the four published packages have one version (a semantic version);
//  2. `pnpm verify` (types, lint, architecture, coverage, builds, api-check, performance budgets), then the builds of
//     the published packages in dependency order (`--skip-verify` skips only `pnpm verify`, to rerun the rest);
//  3. `pnpm pack` of each published package into a temporary directory; each packed package.json has no `workspace:`
//     range, names no private workspace package, and depends on its published siblings at exactly the version;
//  4. the four tarballs installed together into an empty project (their other dependencies from the registry):
//     `aspec --version` prints the version, `aspec lint` lints a small OpenAPI document (exit 0 or 1), a missing file
//     exits 3, and every public entry of every package imports;
//  5. the working tree is still clean (the gates changed no tracked file).

import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parse } from "yaml"
import {
  FILTERS,
  PUBLIC,
  ROOT,
  assertCleanTree,
  fail,
  lockstepVersion,
  privatePackages,
  readJson,
  run,
  runMain,
  type PublicPackage,
} from "./lib.ts"

interface Manifest {
  name: string
  version: string
  exports?: Record<string, unknown>
  [field: string]: unknown
}

const DEPENDENCY_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"] as const

const args = process.argv.slice(2)

const section = (title: string): void => console.log(`\n== ${title}`)

/** Packs one package and returns the tarball path. */
const pack = (pkg: PublicPackage, destination: string): string => {
  const before = new Set(readdirSync(destination))
  execFileSync("pnpm", ["pack", "--pack-destination", destination], {
    cwd: join(ROOT, pkg.dir),
    stdio: ["ignore", "ignore", "inherit"],
  })
  const created = readdirSync(destination).filter((file) => !before.has(file) && file.endsWith(".tgz"))
  if (created.length !== 1) fail(`pnpm pack of ${pkg.name} wrote ${created.length} tarballs`)
  return join(destination, created[0] ?? "")
}

const packedManifest = (tarball: string): Manifest =>
  JSON.parse(execFileSync("tar", ["-xOzf", tarball, "package/package.json"], { encoding: "utf8" })) as Manifest

/** The problems of one packed package.json. */
const manifestProblems = (manifest: Manifest, version: string, privateNames: ReadonlySet<string>): string[] => {
  const problems: string[] = []
  const text = JSON.stringify(manifest)
  if (text.includes("workspace:")) problems.push("has a workspace: range")
  for (const name of privateNames) if (text.includes(`"${name}"`)) problems.push(`names the private package ${name}`)
  if (manifest.version !== version) problems.push(`has version ${manifest.version}, not ${version}`)
  for (const field of DEPENDENCY_FIELDS) {
    const deps = (manifest[field] ?? {}) as Record<string, string>
    for (const sibling of PUBLIC)
      if (deps[sibling.name] !== undefined && deps[sibling.name] !== version)
        problems.push(`${field} has ${sibling.name}@${deps[sibling.name]}, not ${version}`)
  }
  return problems
}

const OPENAPI = `openapi: 3.1.0
info:
  title: Release smoke test
  version: "1"
paths:
  /pets:
    get:
      responses:
        "200":
          description: The pets
`

/** Installs the tarballs into an empty project: the published siblings resolve to the tarballs, not the registry. */
const installTarballs = (dir: string, tarballs: ReadonlyMap<string, string>): void => {
  const files = Object.fromEntries([...tarballs].map(([name, path]) => [name, `file:${path}`]))
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ name: "release-smoke", private: true, type: "module", dependencies: files }, null, 2)}\n`,
  )
  // the workspace's exclusions from the minimum release age apply to the published packages' dependencies too
  const workspace = parse(readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf8")) as Record<string, unknown>
  const settings = { overrides: files, minimumReleaseAgeExclude: workspace["minimumReleaseAgeExclude"] ?? [] }
  writeFileSync(join(dir, "pnpm-workspace.yaml"), JSON.stringify(settings, null, 2))
  run("pnpm", ["install", "--no-frozen-lockfile"], { cwd: dir })
}

/** Runs the installed `aspec` and returns its exit code and output. */
const aspec = (dir: string, args: readonly string[]): { status: number; output: string } => {
  try {
    const out = execFileSync(join(dir, "node_modules", ".bin", "aspec"), args, {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
    })
    return { status: 0, output: out }
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string }
    return { status: e.status ?? -1, output: `${e.stdout ?? ""}${e.stderr ?? ""}` }
  }
}

const IMPORT_ALL = `
const specifiers = JSON.parse(process.argv[1])
for (const specifier of specifiers) {
  const module = await import(specifier)
  console.log(\`  \${specifier}: \${Object.keys(module).length} exports\`)
}
const { lint } = await import("@api-spec/lint")
const results = await lint("openapi.yaml")
if (!Array.isArray(results)) throw new Error("lint() did not return an array")
console.log(\`  lint(): \${results.length} results\`)
`

const smoke = (dir: string, version: string, manifests: readonly Manifest[]): void => {
  writeFileSync(join(dir, "openapi.yaml"), OPENAPI)
  const versionOut = aspec(dir, ["--version"])
  if (versionOut.status !== 0 || versionOut.output.trim() !== version)
    fail(`aspec --version: exit ${versionOut.status}, output ${JSON.stringify(versionOut.output)}`)
  console.log(`aspec --version: ${versionOut.output.trim()}`)
  const lint = aspec(dir, ["lint", "openapi.yaml"])
  if (lint.status !== 0 && lint.status !== 1) fail(`aspec lint openapi.yaml: exit ${lint.status}\n${lint.output}`)
  console.log(`aspec lint openapi.yaml: exit ${lint.status}\n${lint.output.trimEnd()}`)
  const missing = aspec(dir, ["lint", "missing.yaml"])
  if (missing.status !== 3) fail(`aspec lint missing.yaml: exit ${missing.status}, not 3\n${missing.output}`)
  console.log("aspec lint missing.yaml: exit 3")
  const specifiers = manifests.flatMap((m) =>
    Object.keys(m.exports ?? {})
      .filter((subpath) => subpath !== "./package.json")
      .map((subpath) => `${m.name}${subpath.slice(1)}`),
  )
  console.log("imports:")
  execFileSync(process.execPath, ["--input-type=module", "-e", IMPORT_ALL, JSON.stringify(specifiers)], {
    cwd: dir,
    stdio: "inherit",
  })
}

const main = (): void => {
  const unknown = args.filter((arg) => arg !== "--skip-verify")
  if (unknown.length > 0) fail(`unknown argument ${unknown.join(" ")}; usage: pnpm release:check [--skip-verify]`)
  section("working tree and versions")
  assertCleanTree("before the release check")
  const version = lockstepVersion()
  console.log(`${PUBLIC.map((p) => p.name).join(", ")}: ${version}`)

  if (args.includes("--skip-verify")) section("pnpm verify skipped (--skip-verify)")
  else {
    section("pnpm verify")
    run("pnpm", ["verify"])
  }
  section("build (dependency order)")
  run("pnpm", ["-r", ...FILTERS, "run", "build"])

  const work = mkdtempSync(join(tmpdir(), "api-spec-release-"))
  try {
    section(`pack into ${work}`)
    const tarballs = join(work, "tarballs")
    mkdirSync(tarballs)
    const privateNames = new Set(privatePackages())
    const packed = new Map<string, string>()
    const manifests: Manifest[] = []
    const problems: string[] = []
    for (const pkg of PUBLIC) {
      const tarball = pack(pkg, tarballs)
      const manifest = packedManifest(tarball)
      packed.set(pkg.name, tarball)
      manifests.push(manifest)
      problems.push(...manifestProblems(manifest, version, privateNames).map((p) => `${pkg.name}: ${p}`))
      console.log(`${pkg.name}: ${tarball}`)
    }
    if (problems.length > 0) fail(`packed package.json:\n${problems.join("\n")}`)
    console.log("packed package.json files: no workspace: ranges, no private packages, siblings at exactly " + version)

    section("install smoke test")
    const project = join(work, "project")
    mkdirSync(project)
    installTarballs(project, packed)
    smoke(project, version, manifests)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }

  section("working tree after the gates")
  assertCleanTree("after the release check (a gate changed tracked files)")
  console.log(`\nrelease:check passed for ${version}`)
}

runMain(main)
