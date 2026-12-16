# type-reachable

Every type can be reached from a root operation type.

| | |
| --- | --- |
| Category | design |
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
}

type Order {
  id: ID!
}
```

Messages:

- Type "Order" cannot be reached from a root type

### Passes (GraphQL)

```graphql
type Query {
  node: Node
}

interface Node {
  id: ID!
}

type User implements Node {
  id: ID!
}
```

