## Changelog

From `v1.0.0` to `HEAD`.

### `SHOP-101`: `Order tracking number` (`<sha:merge:SHOP-101>`)

- non-breaking: `GET /api/v1/orders` (`listOrders`) changed, now `v1.1`
  - response `200` → `items[]` → `trackingNumber`: added (non-breaking)
- non-breaking: `GET /api/v1/orders/{orderId}` (`getOrder`) changed, now `v1.1`
  - response `200` → `trackingNumber`: added (non-breaking)
- non-breaking: `PATCH /api/v1/orders/{orderId}` (`updateOrder`) changed, now `v1.1`
  - response `200` → `trackingNumber`: added (non-breaking)
- non-breaking: `POST /api/v1/orders` (`createOrder`) changed, now `v1.1`
  - request → `trackingNumber`: excluded (non-breaking)
  - response `201` → `trackingNumber`: added (non-breaking)
- documentation: `DELETE /api/v1/products/{sku}` (`deleteProduct`) changed, now `v1.1`
  - `summary`: added (documentation)
- Model `schemas/Order.yaml`: `v1.0` → `v1.1` (revision)

### `SHOP-102`: `Stock movement history` (`<sha:merge:SHOP-102>`)

- non-breaking: `GET /api/v1/stock/{sku}/history` (`getStockHistory`) added, now `v1.0`
- Added: `GET /api/v1/stock/{sku}/history`
- Model `types/StockMovementKind.yaml`: `v1.0` (new)

### `SHOP-103`: `Customer loyalty tier and delivery instructions` (`<sha:merge:SHOP-103>`)

- non-breaking: `GET /api/v1/orders` (`listOrders`) changed, now `v1.2`
  - response `200` → `items[]` → `customer` → `loyaltyTier`: added (non-breaking)
  - response `200` → `items[]` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- non-breaking: `GET /api/v1/orders/{orderId}` (`getOrder`) changed, now `v1.2`
  - response `200` → `customer` → `loyaltyTier`: added (non-breaking)
  - response `200` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- non-breaking: `PATCH /api/v1/orders/{orderId}` (`updateOrder`) changed, now `v1.2`
  - response `200` → `customer` → `loyaltyTier`: added (non-breaking)
  - response `200` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- non-breaking: `POST /api/v1/orders` (`createOrder`) changed, now `v1.2`
  - request → `customer` → `loyaltyTier`: added (non-breaking)
  - request → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
  - response `201` → `customer` → `loyaltyTier`: added (non-breaking)
  - response `201` → `note` → `description`: changed from `Note from the customer` to `Delivery instructions` (documentation)
- Model `schemas/Order.yaml`: `v1.1` → `v1.2` (revision)

### `SHOP-104`: `Customer comment and warehouse postal code` (`<sha:merge:SHOP-104>`)

- Model `schemas/Warehouse.yaml`: `v1.0` → `v1.1` (revision)
- Resolution: `SHOP-104` `454ce909bb84` (K1) `schemas/Order.yaml` `/properties/note/description`: took the target's value (no API change); the target's change came from `SHOP-103`

### `SHOP-105`: `Order confirmations need an e-mail address` (`<sha:merge:SHOP-105>`)

- deprecated: `POST /api/v1/orders` (`createOrder`) deprecated, now `v1.3`, superseded by `createOrderV2`
  - response `409`: added (non-breaking)
- non-breaking: `POST /api/v2/orders` (`createOrderV2`) added, now `v1.0`, new version of `createOrder`
  - Against `createOrder`: request: required `customerEmail` added (**breaking**)
- New endpoint versions: `POST /api/v2/orders` (`createOrderV2`) supersedes `createOrder`
- Deprecated: `POST /api/v1/orders`
