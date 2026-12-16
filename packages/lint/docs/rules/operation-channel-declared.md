# operation-channel-declared

Operations of the root refer to channels of the root.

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
operations:
  sendUser:
    action: send
    channel: { $ref: '#/components/channels/users' }
components:
  channels:
    users: { address: users }
```

Messages:

- Operation "sendUser" refers to a channel outside "channels"

### Passes (AsyncAPI)

```yaml
asyncapi: 3.0.0
info: { title: t, version: '1' }
channels:
  users: { address: users }
operations:
  sendUser:
    action: send
    channel: { $ref: '#/channels/users' }
```

