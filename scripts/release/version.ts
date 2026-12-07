// `pnpm release:version <version>`: sets one version on the four published packages (lockstep).
//
// `pnpm version` does the work: it validates the version (a semantic version or major, minor, patch, premajor,
// preminor, prepatch, prerelease), refuses a working tree with changes, and writes the `version` fields; in recursive
// mode it creates no commit and no tag. The internal dependencies are `workspace:*`, so they need no change (pnpm writes
// the exact version on publish). The one other place that names the version is the `aspec` serializer id, which names
// the exact `@api-spec/yaml` version its canonical bytes are qualified against; it is rewritten here. Changelogs are
// written by hand and never touched.

import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { FILTERS, ROOT, fail, lockstepVersion, run, runMain } from "./lib.ts"

const SERIALIZER = join(ROOT, "packages", "cli", "src", "yaml", "serialize.ts")
const SERIALIZER_ID = /(export const SERIALIZER_ID = '@api-spec\/yaml@)[^']+(';)/

runMain(() => {
  const [target, ...rest] = process.argv.slice(2)
  if (target === undefined || rest.length > 0) fail("usage: pnpm release:version <version>")
  const previous = lockstepVersion()
  const source = readFileSync(SERIALIZER, "utf8")
  if (!SERIALIZER_ID.test(source)) fail(`no SERIALIZER_ID in ${SERIALIZER}`)
  run("pnpm", ["-r", ...FILTERS, "version", target ?? ""])
  const version = lockstepVersion()
  writeFileSync(SERIALIZER, source.replace(SERIALIZER_ID, `$1${version}$2`))
  console.log(`\n${previous} -> ${version}. Next: write the CHANGELOG.md entries, commit, then pnpm release:check.`)
})
