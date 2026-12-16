# deprecation-reason-present

Deprecations give a reason.

| | |
| --- | --- |
| Category | docs |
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
  name: String
  fullName: String @deprecated
}
```

Messages:

- Deprecated field "User.fullName" gives no reason

### Passes (GraphQL)

```graphql
type Query {
  user: User
}

type User {
  name: String
  fullName: String @deprecated(reason: "Use name.")
}
```

