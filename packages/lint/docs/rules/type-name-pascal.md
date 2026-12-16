# type-name-pascal

Type names are PascalCase.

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
  user: user_profile
}

type user_profile {
  id: ID!
}
```

Messages:

- Type "user_profile" is not PascalCase

### Passes (GraphQL)

```graphql
type Query {
  user: UserProfile
}

type UserProfile {
  id: ID!
}
```

