# id-field-present

Object types have an identifying field.

| | |
| --- | --- |
| Category | design |
| API types | GraphQL |
| Versions | `graphapi` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `name` | string | `"id"` | any | The name of the identifying field |

## Examples

### Reported (GraphQL)

```graphql
type Query {
  user: User
}

type User {
  name: String
}
```

Messages:

- Object type "User" has no "id" field

### Passes (GraphQL)

```graphql
type Query {
  user: User
}

type User {
  id: ID!
  name: String
}
```

### Passes (GraphQL)

With the options `{"name":"uuid"}`:

```graphql
type Query {
  user: User
}

type User {
  uuid: ID!
}
```

