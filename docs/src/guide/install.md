# Install

The packages need Node.js 22.18 or newer. The `aspec` command also needs git for everything except `aspec lint`.

## The command

```bash
pnpm add --global @api-spec/cli     # or: npm install --global @api-spec/cli
aspec --version
```

Without a global install, run it through your package manager:

```bash
npx -p @api-spec/cli aspec --help
```

In a project, add it as a development dependency and call it from a script:

```bash
pnpm add --save-dev @api-spec/cli
```

## The libraries

| Package | What | Install |
| --- | --- | --- |
| `@api-spec/lint` | the linter as a library, and `@api-spec/lint/embed` for browsers and workers | `pnpm add @api-spec/lint` |
| `@api-spec/jv` | JSON Schema validation and example validation | `pnpm add @api-spec/jv` |
| `@api-spec/yaml` | YAML reader and writer, no dependencies | `pnpm add @api-spec/yaml` |

The four packages are released together with one version: keep them on the same version when you install more than one.

## Vendor tools

`aspec lint` runs Spectral, Redocly CLI, graphql-eslint and buf configurations through those tools. Their packages are optional: install the ones your configuration uses next to `@api-spec/cli` or `@api-spec/lint`. See [Vendor tools](/lint/vendor-tools).
