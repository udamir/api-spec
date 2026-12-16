# enum-value-upper

Enum values are UPPER_SNAKE_CASE.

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
  status: Status
}

enum Status {
  ACTIVE
  onHold
}
```

Messages:

- Enum value "onHold" of "Status" is not UPPER_SNAKE_CASE

### Passes (GraphQL)

```graphql
type Query {
  status: Status
}

enum Status {
  ACTIVE
  ON_HOLD
}
```

