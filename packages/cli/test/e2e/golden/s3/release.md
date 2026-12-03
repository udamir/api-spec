## API diff

Base `v1.0.0` (`<sha:base>`) → head `working tree`: complete.

### 1. Verdict

**Non-breaking: 2 endpoints added, 0 removed, 5 changed (1 deprecated).**

- Highest class: non-breaking
- Approval required: **yes** (major model version)

### 2. Migrations

- Recorded-change verification (RV-016): passed.
- `SHOP-101`: `Order tracking number`
- `SHOP-102`: `Stock movement history`
- `SHOP-103`: `Customer loyalty tier and delivery instructions`
- `SHOP-104`: `Customer comment and warehouse postal code`
- `SHOP-105`: `Order confirmations need an e-mail address`

### 3. Policy and provenance

None.

### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `schemas/Order.yaml` | `v1.0` → `v1.2` | revision | 5 |
| `schemas/Warehouse.yaml` | `v1.0` → `v2.0` | **major**, code owner | 0 |
| `types/StockMovementKind.yaml` | `v1.0` | new | 1 |

#### `schemas/Order.yaml`

- `customer` → `loyaltyTier`: added (non-breaking)
- `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- `trackingNumber`: added (non-breaking)
- Recorded by `SHOP-101` (`v1.1`): `add /properties/trackingNumber`
- Recorded by `SHOP-103` (`v1.2`): `update /properties/note/description`, `add /properties/customer/properties/loyaltyTier`
- Reaches 5: `createOrder`, `createOrderV2`, `getOrder`, `listOrders`, `updateOrder`
- Cascade: 4 endpoint files moved their reference: `api/orders/createOrder.yaml`, `api/orders/getOrder.yaml`, `api/orders/listOrders.yaml`, `api/orders/updateOrder.yaml`

#### `schemas/Warehouse.yaml`

- `zip`: renamed to `postalCode` (request **breaking**, response non-breaking)
- Recorded by `SHOP-104` (`v2.0`): `rename /properties/zip to postalCode`

#### `types/StockMovementKind.yaml`

- Recorded by `SHOP-102` (`v1.0`): `new`
- Reaches 1: `getStockHistory`

### 5. Copy groups and response groups

#### Response group `BadRequest`

- Added (1): `createOrderV2` `/responses/400`

### 6. Endpoints

#### `DELETE /api/v1/products/{sku}` (`deleteProduct`): changed, documentation

- `summary`: added (documentation)
- Revisions: `v1.1` (`SHOP-101`)

#### `GET /api/v1/orders` (`listOrders`): changed, non-breaking

- response `200` → `items[]` → `customer` → `loyaltyTier`: added (non-breaking)
- response `200` → `items[]` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- response `200` → `items[]` → `trackingNumber`: added (non-breaking)
- Revisions: `v1.1` (`SHOP-101`), `v1.2` (`SHOP-103`)

#### 2 endpoints: `GET /api/v1/orders/{orderId}` (`getOrder`), `PATCH /api/v1/orders/{orderId}` (`updateOrder`): changed, non-breaking

- response `200` → `customer` → `loyaltyTier`: added (non-breaking)
- response `200` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- response `200` → `trackingNumber`: added (non-breaking)
- Revisions: `getOrder` `v1.1` (`SHOP-101`), `getOrder` `v1.2` (`SHOP-103`), `updateOrder` `v1.1` (`SHOP-101`), `updateOrder` `v1.2` (`SHOP-103`)

#### `GET /api/v1/stock/{sku}/history` (`getStockHistory`): added, non-breaking

- Revisions: `v1.0` (`SHOP-102`)

#### `POST /api/v1/orders` (`createOrder`): deprecated, non-breaking

- Superseded by `createOrderV2`
- request → `customer` → `loyaltyTier`: added (non-breaking)
- request → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- request → `trackingNumber`: excluded (non-breaking)
- response `201` → `customer` → `loyaltyTier`: added (non-breaking)
- response `201` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- response `201` → `trackingNumber`: added (non-breaking)
- response `409`: added (non-breaking)
- Revisions: `v1.1` (`SHOP-101`), `v1.2` (`SHOP-103`), `v1.3` (`SHOP-105`)

#### `POST /api/v2/orders` (`createOrderV2`): added, non-breaking

- New version of `createOrder`
- Against `createOrder`: request: required `customerEmail` added (**breaking**)
- Groups: `BadRequest`
- Revisions: `v1.0` (`SHOP-105`)

### 7. Renames and moves

None.

### 8. Decisions

- `SHOP-104` `454ce909bb84` (K1) `schemas/Order.yaml` `/properties/note/description`: took the target's value (non-breaking); the target's change came from `SHOP-103`

### 9. Unclassified

None.
