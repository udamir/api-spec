// Packs `@api-spec/jv` and `@api-spec/lint` as npm would publish them (`pnpm pack`: `files`, `publishConfig`, `workspace:`
// versions replaced) and installs the tarballs into `.work/node_modules` the way a consumer gets them: each package
// extracted, its runtime dependencies linked to the workspace's installed copies (no registry access, the exact
// versions the workspace tests). Every other check reads the packages from there, never from the workspace sources.

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs"
import { dirname, join } from "node:path"
import { PACKAGES, type PublishedPackage } from "../entries.ts"

export const ROOT = join(import.meta.dirname, "..")
export const PACKAGES_DIR = join(ROOT, "..")
export const WORK = join(ROOT, ".work")
export const TARBALLS = join(WORK, "tarballs")
export const MODULES = join(WORK, "node_modules")

/**
 * Where a packed package is extracted (outside `node_modules`, so that API Extractor analyses its declaration files as
 * the package's own; `node_modules/<name>` links to it, so dependents resolve it as a consumer would).
 */
export const installed = (pkg: PublishedPackage): string => join(WORK, "packages", pkg.short)

/** The tarball `pnpm pack` wrote for a package. */
export const tarball = (pkg: PublishedPackage): string => {
  const prefix = pkg.name.replace("@", "").replace("/", "-")
  const file = readdirSync(TARBALLS).find((name) => name.startsWith(`${prefix}-`) && name.endsWith(".tgz"))
  if (file === undefined) throw new Error(`no tarball of ${pkg.name} in ${TARBALLS}`)
  return join(TARBALLS, file)
}

interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
}

const readManifest = (dir: string): Manifest => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest

const link = (name: string, target: string): void => {
  const at = join(MODULES, name)
  if (existsSync(at)) return
  mkdirSync(dirname(at), { recursive: true })
  symlinkSync(target, at, "dir")
}

/** Links the runtime dependencies of a packed package to the workspace's copies (published siblings excepted). */
const linkDependencies = (pkg: PublishedPackage): void => {
  const manifest = readManifest(installed(pkg))
  const names = [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.optionalDependencies ?? {})]
  for (const name of names) {
    if (PACKAGES.some((other) => other.name === name)) continue
    const source = join(PACKAGES_DIR, pkg.dir, "node_modules", name)
    if (!existsSync(source)) throw new Error(`${pkg.name}: dependency ${name} is not installed in the workspace`)
    link(name, realpathSync(source))
  }
}

const packOne = (pkg: PublishedPackage): void => {
  execFileSync("pnpm", ["pack", "--pack-destination", TARBALLS], {
    cwd: join(PACKAGES_DIR, pkg.dir),
    stdio: ["ignore", "ignore", "inherit"],
  })
  const target = installed(pkg)
  mkdirSync(target, { recursive: true })
  execFileSync("tar", ["-xzf", tarball(pkg), "-C", target, "--strip-components=1"])
  link(pkg.name, target)
}

/** Packs and installs both packages (after `pnpm -r build`). */
export const pack = (): void => {
  rmSync(WORK, { recursive: true, force: true })
  mkdirSync(TARBALLS, { recursive: true })
  for (const pkg of PACKAGES) packOne(pkg)
  for (const pkg of PACKAGES) linkDependencies(pkg)
  // the type tests and the consumer fixture resolve Node's types and `expect-type` from here
  link("@types/node", realpathSync(join(ROOT, "node_modules", "@types", "node")))
  link("expect-type", realpathSync(join(ROOT, "node_modules", "expect-type")))
}

if (import.meta.main) pack()
