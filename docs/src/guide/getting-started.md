# Getting started

api-spec has two tools in one command, `aspec`:

- **The contract tree.** `aspec` keeps a REST API contract, written in OpenAPI, as a versioned source tree in git and changes it only through migrations. Reviewers read the migration and an API-level report of what it does.
- **The linter.** `aspec lint` checks OpenAPI, AsyncAPI, Arazzo, GraphQL schemas and protobuf modules with its own rules, or with the configuration of the tool you use today. It needs no tree and no git.

[Install](/guide/install) the command first.

## Lint a document

```bash
aspec lint openapi.yaml
```

Without a configuration, `aspec lint` runs the preset `aspec:recommended`. Pick another preset with `--ruleset`:

```bash
aspec lint --ruleset aspec:all openapi.yaml
aspec lint --ruleset aspec:security "specs/**/*.yaml"
```

Learn what a rule checks, and how your configuration sets it:

```bash
aspec lint explain operation-tags-present
```

To configure the rules, add an `aspec-lint.yaml` next to your documents:

```yaml
extends:
  - aspec:recommended
rules:
  operation-tags-present: off
  path-segment-casing: { severity: error, options: { casing: kebab } }
```

Already using Spectral or Redocly CLI? `aspec lint` runs a `.spectral.yaml` or `redocly.yaml` it finds through that tool, and `aspec lint convert` turns it into native rules. See [Migrating](/lint/migration/).

Try the linter in your browser on the [demo](/demo) page.

## Keep a contract as a tree

```bash
# Import a contract once (OpenAPI 3.0 or 3.1)
aspec init contracts/shop.yaml
git add -A && git commit -m "Import the shop API"

# Every change is a migration on a branch
git switch -c feature/SHOP-101
aspec migration new SHOP-101 "Orders carry a tracking number"
# edit migrations/SHOP-101.yaml, or edit the tree files and capture the edits
aspec migration capture
aspec migration apply
aspec check

# Make the branch mergeable
aspec prepare --target origin/main
```

Next:

- [The contract tree](/cli/tree): what `aspec init` writes.
- [Migrations](/cli/migrations): the migration file and its commands.
- [Merging and rebasing](/cli/merging): parallel branches and the merge driver.
- [Checks, reports and CI](/cli/reports): `check`, `diff`, `changelog` and report formats.
- [Command reference](/cli/commands): every command and option.
