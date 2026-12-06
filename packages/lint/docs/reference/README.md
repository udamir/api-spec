# API reference

The public API of `@aspec/lint`, one page per entry group. What each class of entry promises, the semver rules and the compatibility suite are in [stability](stability.md); `@aspec/jv` is documented in [its README](../../../jv/README.md).

| Page | Entries | Class |
|---|---|---|
| [rule](rule.md) | `@aspec/lint/rule`: `defineRule`, rule fields, the node view, the rule context, reports and results | frozen |
| [kinds](kinds.md) | `@aspec/lint/kinds`: kind-tree providers for third-party formats | frozen |
| [library](library.md) | `@aspec/lint`, `@aspec/lint/embed`: `lint`, `createLinter`, `loadRuleset`, `explain`, embedding | product |
| [formats](formats.md) | `@aspec/lint/reporters`, `@aspec/lint/reporters/redocly`: output formats | product |
| [convert](convert.md) | `@aspec/lint/convert`: `convert`, `verify` | product |
| [compat](compat.md) | `@aspec/lint/compat`: Spectral's API and the frozen converter helpers | follows Spectral; helpers frozen |
| [stability](stability.md) | classes per entry, what needs a major version, extension points, deprecation, the compatibility suite | – |

`@aspec/lint/cli` is internal (the `aspec` package's command module) and has no reference page.
