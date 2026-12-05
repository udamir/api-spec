// The package version: part of every cache key, and the SARIF tool version.

import packageJson from "../package.json" with { type: "json" }

export const VERSION: string = packageJson.version
