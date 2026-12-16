# rpc-name-pascal

RPC names are PascalCase.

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

message Empty {}

service PetService {
  rpc ping(Empty) returns (Empty);
}
```

Messages:

- RPC "ping" is not PascalCase

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message Empty {}

service PetService {
  rpc Ping(Empty) returns (Empty);
}
```

