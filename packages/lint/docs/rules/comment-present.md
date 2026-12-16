# comment-present

Services, RPCs, messages, fields and enums have a comment.

| | |
| --- | --- |
| Category | docs |
| API types | protobuf |
| Versions | `protoapi` |
| Presets | `aspec:all` |
| Default severity | warn |

## Options

| Option | Type | Default | Values | What it changes |
| --- | --- | --- | --- | --- |
| `kinds` | string-list | `["services","rpcs","messages"]` | `services`, `rpcs`, `messages`, `fields`, `enums` | The kinds of definitions that need a comment |

## Examples

### Reported (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

// A pet of the store.
message Pet {}

message GetPetRequest {}

// The pets of the store.
service PetService {
  rpc GetPet(GetPetRequest) returns (Pet);
}
```

Messages:

- Message "GetPetRequest" has no comment
- RPC "GetPet" has no comment

### Passes (protobuf)

```protobuf
syntax = "proto3";

package pets.v1;

// A pet of the store.
message Pet {
  string name = 1;
}

// The pets of the store.
service PetService {
  // Returns one pet.
  rpc GetPet(Pet) returns (Pet);
}
```

### Reported (protobuf)

With the options `{"kinds":["fields","enums"]}`:

```protobuf
syntax = "proto3";

package pets.v1;

// A pet of the store.
message Pet {
  string name = 1;
}

enum PetKind {
  PET_KIND_UNSPECIFIED = 0;
}
```

Messages:

- Enum "PetKind" has no comment
- Field "Pet.name" has no comment

