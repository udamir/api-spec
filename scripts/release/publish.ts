// `pnpm release:publish [--dry-run] [--skip-check]`: publishes the four packages to npm.
//
// Runs `release:check` first (`--skip-check` skips it: only for resuming a failed run on a commit it passed on), then
// `pnpm -r publish` on the published packages, one at a time in dependency order (`@api-spec/jv`, `@api-spec/yaml`,
// `@api-spec/lint`, `@api-spec/cli`). pnpm writes each `workspace:*` dependency as the exact version and skips a package
// whose version is already on npm, so a failed run can be rerun. The dist-tag is `next` for a prerelease version and
// `latest` otherwise. Provenance only in GitHub Actions with an OIDC token (`id-token: write`); a local publish has none.
// In the publish workflow, RELEASE_TAG (the release's tag) must be `v<version>` and RELEASE_PRERELEASE (`true` or
// `false`) must match the version.

import { execFileSync } from "node:child_process"
import { join } from "node:path"
import { FILTERS, PUBLIC, ROOT, distTag, fail, lockstepVersion, run, runMain } from "./lib.ts"

const OPTIONS = new Set(["--dry-run", "--skip-check"])

/** Whether npm already has this version of the package (a failed lookup counts as no). */
const onNpm = (name: string, version: string): boolean => {
  try {
    const out = execFileSync("pnpm", ["view", `${name}@${version}`, "version"], { encoding: "utf8", stdio: "pipe" })
    return out.trim() === version
  } catch {
    return false
  }
}

const checkRelease = (version: string, tag: string): void => {
  const releaseTag = process.env["RELEASE_TAG"]
  if (releaseTag && releaseTag !== `v${version}`) fail(`the release tag ${releaseTag} is not v${version}`)
  const prerelease = process.env["RELEASE_PRERELEASE"]
  if (prerelease && (prerelease === "true") !== (tag === "next"))
    fail(`${version} goes to ${tag}, but the GitHub release is ${prerelease === "true" ? "" : "not "}a pre-release`)
}

runMain(() => {
  const args = process.argv.slice(2)
  const unknown = args.filter((arg) => !OPTIONS.has(arg))
  if (unknown.length > 0) fail(`unknown argument ${unknown.join(" ")}; usage: pnpm release:publish [--dry-run] [--skip-check]`)
  const dryRun = args.includes("--dry-run")
  const version = lockstepVersion()
  const tag = distTag(version)
  checkRelease(version, tag)

  if (!args.includes("--skip-check")) run(process.execPath, [join(ROOT, "scripts", "release", "check.ts")])

  const provenance = process.env["GITHUB_ACTIONS"] === "true" && Boolean(process.env["ACTIONS_ID_TOKEN_REQUEST_URL"])
  console.log(`\n== ${dryRun ? "dry run: " : ""}publish ${version} under the dist-tag ${tag}, provenance ${provenance ? "on" : "off"}`)
  for (const [index, pkg] of PUBLIC.entries())
    console.log(`${index + 1}. ${pkg.name}@${version}${onNpm(pkg.name, version) ? ": already on npm, skipped" : ""}`)

  run("pnpm", [
    "-r",
    ...FILTERS,
    "--workspace-concurrency",
    "1",
    "publish",
    "--access",
    "public",
    "--tag",
    tag,
    "--no-git-checks",
    // release:check verified and built the packages; the packages' prepublishOnly would verify each again
    "--ignore-scripts",
    ...(provenance ? ["--provenance"] : []),
    ...(dryRun ? ["--dry-run"] : []),
  ])
})
