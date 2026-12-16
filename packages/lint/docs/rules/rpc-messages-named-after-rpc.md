# rpc-messages-named-after-rpc

The request and response messages of every RPC are named after it.

| | |
| --- | --- |
| Category | naming |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

None.

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message PetQuery {}

message Pet {}

service PetService {
  rpc GetPet(PetQuery) returns (Pet);
}
```

Messages:

- Request message of RPC "GetPet" is "PetQuery" instead of "GetPetRequest"
- Response message of RPC "GetPet" is "Pet" instead of "GetPetResponse"

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

message GetPetRequest {}

message GetPetResponse {}

service PetService {
  rpc GetPet(GetPetRequest) returns (GetPetResponse);
}
```

