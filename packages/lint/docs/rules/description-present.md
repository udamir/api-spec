# description-present

Schema elements have a description.

| | |
| --- | --- |
| Category | docs |
| API types | GraphQL |
| Versions | `graphapi` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `kinds` | string-list | `["types","fields"]` | `types`, `fields`, `arguments`, `enumValues`, `directives` | The kinds of elements that need a description |

## Examples

### Reported (GraphQL)

```graphql
"""The entry points."""
type Query {
  "The signed-in user."
  me: User
}

type User {
  name: String
}
```

Messages:

- Object type "User" has no description
- Field "User.name" has no description

### Passes (GraphQL)

```graphql
"""The entry points."""
type Query {
  "The signed-in user."
  me: User
}

"A person."
type User {
  "The full name."
  name: String
}
```

### Reported (GraphQL)

With the options `{"kinds":["arguments"]}`:

```graphql
"The entry points."
type Query {
  "Users."
  users(first: Int): [String]
}
```

Messages:

- Argument "first" of "Query.users" has no description

