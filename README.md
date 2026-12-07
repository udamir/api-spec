# api-spec

api-spec is the home of **ASpec** and its command line, `aspec`: it keeps a REST API contract, written in OpenAPI, as a versioned source tree in git, changes it only through reviewed migrations, merges parallel branches by API meaning, and lints OpenAPI, AsyncAPI, Arazzo, GraphQL and protobuf with `aspec lint`.

```bash
npm install --global @api-spec/cli     # or: pnpm add --global @api-spec/cli
aspec --help
aspec lint openapi.yaml
```

## Packages

| Package | What it is | Install |
| --- | --- | --- |
| [`@api-spec/cli`](packages/cli) | The `aspec` command: contract tree, migrations, merge driver, reports and `aspec lint` | `npm install --global @api-spec/cli` |
| [`@api-spec/lint`](packages/lint) | The linter behind `aspec lint` as a library: Spectral rulesets, `redocly.yaml`, vacuum and buf configurations, custom rules | `npm install @api-spec/lint` |
| [`@api-spec/jv`](packages/jv) | JSON Schema validator (draft 4 to 2020-12) with Ajv-identical errors and no Ajv at run time | `npm install @api-spec/jv` |
| [`@api-spec/yaml`](packages/yaml) | YAML parser and writer without a depth limit, no dependencies and no Node built-ins | `npm install @api-spec/yaml` |

Each package's README has its documentation. Node.js 22.18 or newer.

## Development

The repository is a pnpm workspace:

```bash
pnpm install
pnpm build           # every package, in dependency order
pnpm verify          # types, lint, tests with coverage, builds, API checks and performance budgets of every package
```

Releases: [RELEASING.md](RELEASING.md).

The repository root also holds the original proof of concept of ASpec (`src/`, `poc/`), run from source with `pnpm aspec <command>`; it is not published.

## License

MIT. `@api-spec/lint`, `@api-spec/jv` and `@api-spec/yaml` also contain code under Apache-2.0, listed in their `NOTICE` files.
