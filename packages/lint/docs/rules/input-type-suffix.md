# input-type-suffix

Input object type names end with a suffix.

| | |
| --- | --- |
| Category | naming |
| API types | GraphQL |
| Versions | `graphapi` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `suffix` | string | `"Input"` | any | The suffix input object type names end with |

## Examples

### Reported (GraphQL)

```graphql
type Query {
  users(filter: UserFilter): [String]
}

input UserFilter {
  name: String
}
```

Messages:

- Input type "UserFilter" does not end with "Input"

### Passes (GraphQL)

```graphql
type Query {
  users(filter: UserFilterInput): [String]
}

input UserFilterInput {
  name: String
}
```

### Passes (GraphQL)

With the options `{"suffix":"Filter"}`:

```graphql
type Query {
  users(filter: UserFilter): [String]
}

input UserFilter {
  name: String
}
```

