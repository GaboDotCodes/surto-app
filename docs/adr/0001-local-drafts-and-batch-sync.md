# Borradores locales y sincronización consolidada en lote hacia Alegra

En **Modo Auto**, los códigos que no existen en Alegra se guardan como **Borradores de Producto** locales y los incrementos de stock de **Productos de Alegra** se acumulan localmente hasta que el operario aprueba un **Lote de Sincronización** en **Revisión Final**, en lugar de crear ítems o emitir ajustes en Alegra en cada escaneo.

## Considered Options

- **Escritura inmediata en Alegra por cada escaneo:** Crear placeholders en `POST /items` y emitir `POST /inventory-adjustments` por cada producto mientras se escanea. Descartada porque contamina el catálogo del POS si una sesión queda a medias, genera decenas de documentos de ajuste individuales por pedido, complica deshacer errores de escaneo y corre el riesgo de corromper el costo promedio ponderado en Alegra al insertar `unitCost: 0`.
- **Acumulación local + sincronización consolidada (elegida):** Persistir cada escaneo al instante en SQLite (`0 ms`), enriquecer en segundo plano y enviar a Alegra únicamente creaciones limpias (con IVA y costo revisados) y ajustes de inventario consolidados por lote.

## Consequences

- El operario puede corregir cantidades, bajar unidades o eliminar líneas erróneas antes de tocar Alegra sin generar ajustes negativos (`out`).
- La sincronización parcial sigue siendo posible en cualquier momento; una vez sincronizada una cantidad (`syncedQuantity > 0`), el MVP bloquea reducciones por debajo de ese valor para evitar desajustes contables involuntarios.
