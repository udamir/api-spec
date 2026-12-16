# channel-parameter-in-address

Every channel parameter is an expression of the channel address.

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
  user/signedup:
    parameters:
      userId: { schema: { type: string } }
```

Messages:

- Parameter "userId" does not appear in channel "user/signedup"

### Passes (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
channels:
  user/{userId}/signedup:
    parameters:
      userId: { schema: { type: string } }
```

