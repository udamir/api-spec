// The version of `@aspec/lint` (the published package this library is bundled into): part of every cache key, and the
// SARIF tool version.

import packageJson from "../../package.json" with { type: "json" }

export const VERSION: string = packageJson.version
