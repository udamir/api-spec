# operation-message-in-channel

Operations list only messages of their channel.

| | |
| --- | --- |
| Category | spec |
| API types | AsyncAPI |
| Versions | `async3` |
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
  users:
    address: users
    messages:
      userSignedUp: { $ref: '#/components/messages/userSignedUp' }
operations:
  sendUser:
    action: send
    channel: { $ref: '#/channels/users' }
    messages:
      - $ref: '#/components/messages/userSignedUp'
components:
  messages:
    userSignedUp: { payload: { type: string } }
```

Messages:

- Message "#/components/messages/userSignedUp" is not a message of channel "users"

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  users:
    address: users
    messages:
      userSignedUp: { $ref: '#/components/messages/userSignedUp' }
operations:
  sendUser:
    action: send
    channel: { $ref: '#/channels/users' }
    messages:
      - $ref: '#/channels/users/messages/userSignedUp'
components:
  messages:
    userSignedUp: { payload: { type: string } }
```

