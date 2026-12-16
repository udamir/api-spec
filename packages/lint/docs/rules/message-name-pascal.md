# message-name-pascal

Message names are PascalCase.

| | |
| --- | --- |
| Category | naming |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:recommended`, `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message pet_info {}
```

Messages:

- Message "pet_info" is not PascalCase

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message PetInfo {}
```

