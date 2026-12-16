# field-name-camel

Field names are camelCase.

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
  first_name: String
}
```

Messages:

- Field "User.first_name" is not camelCase

### Passes (GraphQL)

```graphql
type Query {
  user: User
}

type User {
  firstName: String
}
```

