# argument-name-camel

Argument names are camelCase.

| | |
| --- | --- |
| Category | naming |
| API types | GraphQL |
| Versions | `graphapi` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (GraphQL)

```graphql
type Query {
  users(first_n: Int): [String]
}
```

Messages:

- Argument "first_n" of "Query.users" is not camelCase

### Passes (GraphQL)

```graphql
type Query {
  users(firstN: Int): [String]
}
```

