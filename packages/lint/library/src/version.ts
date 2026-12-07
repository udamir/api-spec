// The version of `@api-spec/lint` (the published package this library is bundled into): part of every cache key, and the
// SARIF tool version.

import packageJson from "../../package.json" with { type: "json" }

/** The version of `@api-spec/lint`, as its `package.json` gives it. */
export const VERSION: string = packageJson.version
