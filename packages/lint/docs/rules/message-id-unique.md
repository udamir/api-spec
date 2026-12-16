# message-id-unique

Message IDs are unique.

| | |
| --- | --- |
| Category | spec |
| API types | AsyncAPI |
| Versions | `async2` |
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
      message: { messageId: user, payload: { type: string } }
components:
  messages:
    User: { messageId: user, payload: { type: string } }
```

Messages:

- Message ID "user" is not unique; also used by the message of channel "users"

### Passes (AsyncAPI)

```yaml
asyncapi: 2.6.0
info: { title: t, version: '1' }
channels:
  users:
    publish:
      message: { $ref: '#/components/messages/User' }
components:
  messages:
    User: { messageId: user, payload: { type: string } }
```

