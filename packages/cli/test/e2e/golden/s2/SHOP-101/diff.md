## API diff

Base `origin/master` (`<sha:base>`) → head `prepared`: complete.

### 1. Verdict

**Non-breaking: 0 endpoints added, 0 removed, 5 changed (0 deprecated).**

- Highest class: non-breaking
- Approval required: no

### 2. Migrations

- Recorded-change verification (RV-016): passed.
- `SHOP-101`: `Order tracking number`

### 3. Policy and provenance

None.

### 4. Models

| Model | Version | Move | Endpoints |
| --- | --- | --- | --- |
| `schemas/Order.yaml` | `v1.0` → `v1.1` | revision | 4 |

#### `schemas/Order.yaml`

- `trackingNumber`: added (non-breaking)
- Recorded by `SHOP-101` (`v1.1`): `add /properties/trackingNumber`
- Reaches 4: `createOrder`, `getOrder`, `listOrders`, `updateOrder`
- Cascade: 4 endpoint files moved their reference: `api/orders/createOrder.yaml`, `api/orders/getOrder.yaml`, `api/orders/listOrders.yaml`, `api/orders/updateOrder.yaml`

### 5. Copy groups and response groups

None.

### 6. Endpoints

#### `DELETE /api/v1/products/{sku}` (`deleteProduct`): changed, documentation

- `summary`: added (documentation)
- Revisions: `v1.1` (`SHOP-101`)

#### `GET /api/v1/orders` (`listOrders`): changed, non-breaking

- response `200` → `items[]` → `trackingNumber`: added (non-breaking)
- Revisions: `v1.1` (`SHOP-101`)

#### 2 endpoints: `GET /api/v1/orders/{orderId}` (`getOrder`), `PATCH /api/v1/orders/{orderId}` (`updateOrder`): changed, non-breaking

- response `200` → `trackingNumber`: added (non-breaking)
- Revisions: `getOrder` `v1.1` (`SHOP-101`), `updateOrder` `v1.1` (`SHOP-101`)

#### `POST /api/v1/orders` (`createOrder`): changed, non-breaking

- request → `trackingNumber`: excluded (non-breaking)
- response `201` → `trackingNumber`: added (non-breaking)
- Revisions: `v1.1` (`SHOP-101`)

### 7. Renames and moves

None.

### 8. Decisions

None.

### 9. Unclassified

None.
