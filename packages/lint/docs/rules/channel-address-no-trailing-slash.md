# channel-address-no-trailing-slash

Channel addresses do not end with a slash.

| | |
| --- | --- |
| Category | design |
| API types | AsyncAPI |
| Versions | `async2`, `async3` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  users:
    address: users/
```

Messages:

- Channel "users/" ends with "/"

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  users:
    address: users
```

