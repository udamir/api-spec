// `package-versioned`: the last component of a package is a version (`v1`, `v2beta1`), so that an incompatible revision
// of the API can live next to the current one in a new package (API best practices: versioned packages).

import { getString } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"

/** A major version, optionally with a point release and a stability suffix: `v1`, `v1p2`, `v2alpha`, `v1beta3`. */
const VERSION = /^v\d+(?:p\d+)?(?:(?:alpha|beta|test)\d*)?$/

/** True when the package's last component is a version. */
export const isVersioned = (pkg: string): boolean => VERSION.test(pkg.slice(pkg.lastIndexOf(".") + 1))

export const packageVersioned = defineNativeRule({
  id: "package-versioned",
  category: "design",
  families: ["protoapi"],
  recommended: true,
  summary: "The last component of every package is a version such as v1",
  rule: {
    messages: { unversioned: 'Package "{package}" has no version suffix such as "v1"' },
    kinds: ["proto:File"],
    visit(node, ctx) {
      const pkg = getString(node.value, "package")
      if (pkg !== undefined && pkg !== "" && !isVersioned(pkg))
        ctx.report({ message: ctx.message("unversioned", { package: pkg }), path: ["package"] })
    },
  },
  examples: [
    {
      kind: "invalid",
      document: 'syntax = "proto3";\n\npackage pets;\n\nmessage Pet {}\n',
      messages: ['Package "pets" has no version suffix such as "v1"'],
    },
    { kind: "valid", document: 'syntax = "proto3";\n\npackage pets.v1beta1;\n\nmessage Pet {}\n' },
  ],
})
