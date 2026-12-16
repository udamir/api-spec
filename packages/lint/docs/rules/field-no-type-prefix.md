# field-no-type-prefix

Field names do not repeat the name of their type.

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
  user: User
}

type User {
  userName: String
}
```

Messages:

- Field "userName" repeats its type name "User"

### Passes (GraphQL)

```graphql
type Query {
  user: User
}

type User {
  name: String
}
```

