# root-types-named

Root operation types have their default names.

| | |
| --- | --- |
| Category | naming |
| API types | GraphQL |
| Versions | `graphapi` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (GraphQL)

```graphql
schema {
  query: RootQuery
}

type RootQuery {
  version: String
}
```

Messages:

- Root query type is named "RootQuery" instead of "Query"

### Passes (GraphQL)

```graphql
schema {
  query: Query
}

type Query {
  version: String
}
```

### Passes (GraphQL)

```graphql
type Query {
  version: String
}
```

