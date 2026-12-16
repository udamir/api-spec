# rpc-messages-unique

Every RPC has request and response messages no other RPC uses.

| | |
| --- | --- |
| Category | design |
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

message GetPetRequest {}

message Pet {}

service PetService {
  rpc GetPet(GetPetRequest) returns (Pet);
  rpc UpdatePet(Pet) returns (Pet);
}
```

Messages:

- RPC "UpdatePet" shares its request message "pets.v1.Pet" with the response of "GetPet"
- RPC "UpdatePet" shares its response message "pets.v1.Pet" with the response of "GetPet"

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

