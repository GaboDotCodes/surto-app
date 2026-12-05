# Reglas de Empaque y Mapeos de SKU de Proveedor en almacenamiento local

Surto modela la conversión de **Empaques Contenedores** (`EAN_CAJA → EAN_SELLO × unitsPerPack`) y los **Mapeos de SKU de Proveedor** (`proveedor + SKU factura ↔ código de barras`) en SQLite local, manteniendo cada **Producto de Alegra** exclusivamente en su unidad de venta final (sello, blíster o unidad).

## Considered Options

- **Kits / variantes o múltiples ítems en Alegra:** Crear tanto la caja como el sello en Alegra o manejar conversiones mediante kits/compuestos. Descartada porque complica el POS de mostrador, duplica referencias en el catálogo de Alegra y no resuelve la equivalencia automática de SKUs internos de distribuidores en facturas electrónicas DIAN.
- **Edición manual de cantidad y costo en cada pedido:** Escanear la caja y obligar al operario a multiplicar unidades y dividir costos manualmente cada vez. Descartada por lenta y propensa a inflar el costo promedio ponderado (`unitCost`) en Alegra.
- **Tablas locales de Reglas de Empaque y Mapeo de SKU en Surto (elegida):** Se configura una sola vez (o asistido al detectar semánticamente una caja y pedir escanear el sello) y en todos los pedidos futuros escanear la caja suma `+unitsPerPack` unidades y prorratea automáticamente el costo de la **Factura de Proveedor**.

## Consequences

- El catálogo de Alegra se mantiene limpio en unidades de venta, mientras Surto se convierte en la fuente de verdad operativa de equivalencias de empaque y SKUs de proveedor (respaldado en `./data/surto.db`).
- Cuando una **Regla de Empaque** vincula `EAN_CAJA` con `EAN_SELLO`, las **Sugerencias Web** consultan por `EAN_SELLO` y verifican primero si `EAN_SELLO` ya existe en Alegra o en la **Sesión de Ingreso** para evitar duplicados.
