# message-example-matches-payload

Message examples match the message payload and headers.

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
  users:
    publish:
      message:
        payload: { type: object, properties: { id: { type: integer } } }
        examples:
          - name: signedUp
            payload: { id: abc }
```

Messages:

- Example "signedUp" does not match the message payload: "id" property type must be integer

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  users:
    address: users
    messages:
      signedUp:
        payload: { type: object, properties: { id: { type: integer } } }
        examples:
          - payload: { id: 1 }
```

