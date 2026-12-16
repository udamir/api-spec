# service-name-pascal

Service names are PascalCase.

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

service pet_service {
  rpc Ping(Empty) returns (Empty);
}
```

Messages:

- Service "pet_service" is not PascalCase

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message Empty {}

service PetService {
  rpc Ping(Empty) returns (Empty);
}
```

