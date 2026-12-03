## API diff

Base `origin/master` (`<sha:merge:SHOP-104>`) → head `prepared`: complete.

### 1. Verdict

**Non-breaking: 1 endpoint added, 0 removed, 1 changed (1 deprecated).**

- Highest class: non-breaking
- Approval required: no

### 2. Migrations

- Recorded-change verification (RV-016): passed.
- `SHOP-105`: `Order confirmations need an e-mail address`

### 3. Policy and provenance

None.

### 4. Models

None.

### 5. Copy groups and response groups

#### Response group `BadRequest`

- Added (1): `createOrderV2` `/responses/400`

### 6. Endpoints

#### `POST /api/v1/orders` (`createOrder`): deprecated, non-breaking

- Superseded by `createOrderV2`
- response `409`: added (non-breaking)
- Revisions: `v1.3` (`SHOP-105`)

#### `POST /api/v2/orders` (`createOrderV2`): added, non-breaking

- New version of `createOrder`
- Against `createOrder`: request: required `customerEmail` added (**breaking**)
- Groups: `BadRequest`
- Revisions: `v1.0` (`SHOP-105`)

### 7. Renames and moves

None.

### 8. Decisions

None.

### 9. Unclassified

None.
