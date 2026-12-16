# channel-address-no-query

Channel addresses have no query string.

| | |
| --- | --- |
| Category | spec |
| API types | AsyncAPI |
| Versions | `async2`, `async3` |
| Presets | `aspec:spec`, `aspec:recommended`, `aspec:all` |
| Default severity | error |

## Options

None.

## Examples

### Reported (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
channels:
  users?status=active: {}
```

Messages:

- Channel "users?status=active" contains a query string

### Passes (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
channels:
  users/active: {}
```

