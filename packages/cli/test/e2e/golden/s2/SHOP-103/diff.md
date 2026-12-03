## API diff

Base `origin/master` (`<sha:merge:SHOP-102>`) → head `prepared`: complete.

### 1. Verdict

**Non-breaking: 0 endpoints added, 0 removed, 4 changed (0 deprecated).**

- Highest class: non-breaking
- Approval required: no

### 2. Migrations

- Recorded-change verification (RV-016): passed.
- `SHOP-103`: `Customer loyalty tier and delivery instructions`

### 3. Policy and provenance

None.

### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `schemas/Order.yaml` | `v1.1` → `v1.2` | revision | 4 |

#### `schemas/Order.yaml`

- `customer` → `loyaltyTier`: added (non-breaking)
- `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- Recorded by `SHOP-103` (`v1.2`): `update /properties/note/description`, `add /properties/customer/properties/loyaltyTier`
- Reaches 4: `createOrder`, `getOrder`, `listOrders`, `updateOrder`
- Cascade: 4 endpoint files moved their reference: `api/orders/createOrder.yaml`, `api/orders/getOrder.yaml`, `api/orders/listOrders.yaml`, `api/orders/updateOrder.yaml`

### 5. Copy groups and response groups

None.

### 6. Endpoints

#### `GET /api/v1/orders` (`listOrders`): changed, non-breaking

- response `200` → `items[]` → `customer` → `loyaltyTier`: added (non-breaking)
- response `200` → `items[]` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- Revisions: `v1.2` (`SHOP-103`)

#### 2 endpoints: `GET /api/v1/orders/{orderId}` (`getOrder`), `PATCH /api/v1/orders/{orderId}` (`updateOrder`): changed, non-breaking

- response `200` → `customer` → `loyaltyTier`: added (non-breaking)
- response `200` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- Revisions: `getOrder` `v1.2` (`SHOP-103`), `updateOrder` `v1.2` (`SHOP-103`)

#### `POST /api/v1/orders` (`createOrder`): changed, non-breaking

- request → `customer` → `loyaltyTier`: added (non-breaking)
- request → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- response `201` → `customer` → `loyaltyTier`: added (non-breaking)
- response `201` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- Revisions: `v1.2` (`SHOP-103`)

### 7. Renames and moves

None.

### 8. Decisions

None.

### 9. Unclassified

None.
