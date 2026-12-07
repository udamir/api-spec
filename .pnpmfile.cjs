// pnpm hooks of the workspace.
//
// beforePacking: the package.json that `pnpm pack` and `pnpm publish` write into a tarball has no devDependencies.
// Consumers never install them, and `@api-spec/lint`'s would name the private workspace packages that its build
// bundles (`@api-spec/lint-*`), which are not on npm.

module.exports = {
  hooks: {
    beforePacking(manifest) {
      delete manifest.devDependencies
      return manifest
    },
  },
}
