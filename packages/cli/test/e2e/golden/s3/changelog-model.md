## Changelog by model

From `v1.0.0` to `HEAD`.

### `schemas/Order.yaml`

- `v1.1` `SHOP-101`: `Order tracking number` (`add /properties/trackingNumber`)
- `v1.2` `SHOP-103`: `Customer loyalty tier and delivery instructions` (`update /properties/note/description`, `add /properties/customer/properties/loyaltyTier`)

### `schemas/Warehouse.yaml`

- `v2.0` `SHOP-104`: `Customer comment and warehouse postal code` (`rename /properties/zip to postalCode`)

### `types/StockMovementKind.yaml`

- `v1.0` `SHOP-102`: `Stock movement history` (`new`)
