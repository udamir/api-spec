# API reference

The public API of `@api-spec/lint`, one page per entry group. What each class of entry promises, the semver rules and the compatibility suite are in [stability](stability.md); `@api-spec/jv` is documented in [its README](../../../jv/README.md).

| Page | Entries | Class |
|---|---|---|
| [rule](rule.md) | `@api-spec/lint/rule`: `defineRule`, rule fields, the node view, the rule context, reports and results | frozen |
| [kinds](kinds.md) | `@api-spec/lint/kinds`: kind-tree providers for third-party formats | frozen |
| [library](library.md) | `@api-spec/lint`, `@api-spec/lint/embed`: `lint`, `createLinter`, `loadRuleset`, `explain`, embedding | product |
| [formats](formats.md) | `@api-spec/lint/reporters`, `@api-spec/lint/reporters/redocly`: output formats | product |
| [convert](convert.md) | `@api-spec/lint/convert`: `convert`, `verify` | product |
| [compat](compat.md) | `@api-spec/lint/compat`: Spectral's API and the frozen converter helpers | follows Spectral; helpers frozen |
| [stability](stability.md) | classes per entry, what needs a major version, extension points, deprecation, the compatibility suite | – |

`@api-spec/lint/cli` is internal (the `@api-spec/cli` package's command module) and has no reference page.
