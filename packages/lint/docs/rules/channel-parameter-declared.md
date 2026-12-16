# channel-parameter-declared

Every expression of a channel address has a parameter.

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
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  userSignedUp:
    address: user/{userId}/signedup
```

Messages:

- Channel "user/{userId}/signedup" has no parameter "userId"

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  userSignedUp:
    address: user/{userId}/signedup
    parameters:
      userId: {}
```

