# Surto — Carga Rápida de Pedidos

Dominio operativo local para recibir pedidos de proveedores en Droguería y Papelería San Miguel, enriquecer catálogo y precios de mercado en Colombia, y sincronizar inventario hacia Alegra.

## Language

**Sesión de Ingreso**:
Lote persistido de recepción de mercancía correspondiente a uno o varios pedidos de proveedor, con estado abierto (`open`) o finalizado (`completed`, reabrible).
_Avoid_: Sesión de pedido, sesión de carga, carrito, orden de compra

**Línea de Ingreso**:
Registro único por código de barras dentro de una **Sesión de Ingreso** que consolida las unidades escaneadas o editadas manualmente (`scannedQuantity`) frente a las ya enviadas a Alegra (`syncedQuantity`).
_Avoid_: SessionItem, fila de escaneo, ítem de sesión

**Producto de Alegra**:
Registro maestro de inventario que ya existe en el catálogo de Alegra y se empareja de forma exacta por su código de referencia.
_Avoid_: Referencia de Alegra, SKU maestro, ítem remoto

**Borrador de Producto**:
Registro local de un código de barras aún inexistente en Alegra que acumula cantidad y datos propuestos en una **Línea de Ingreso** antes de aprobar su creación definitiva.
_Avoid_: Producto temporal, placeholder, pre-ítem

**Sugerencia Web**:
Conjunto de título, presentación, descripción, imagen y rango de precios de mercado en COP obtenido externamente para enriquecer un **Borrador de Producto** o verificar un **Producto de Alegra**.
_Avoid_: Scraping, resultado web, caché externa

**Lote de Sincronización**:
Envío consolidado hacia Alegra de las creaciones de **Borradores de Producto** aprobados y de los deltas pendientes de inventario de **Productos de Alegra** de una **Sesión de Ingreso**.
_Avoid_: Push, guardado masivo, commit de inventario

**Modo Asistido**:
Modo de operación enfocado en revisar o editar cada **Línea de Ingreso** mientras se escanea, sin bloquear la captura del siguiente código.
_Avoid_: Modo manual, modo detallado

**Modo Auto**:
Modo de operación para escaneo continuo a máxima velocidad que acumula cantidades y ejecuta consultas y **Sugerencias Web** en segundo plano, difiriendo las aprobaciones a la **Revisión Final**.
_Avoid_: Modo rápido, modo batch, escaneo ciego

**Revisión Final**:
Vista de cierre de una **Sesión de Ingreso** donde el operario valida **Borradores de Producto**, alertas de divergencia, precios sugeridos y deltas de stock antes de ejecutar un **Lote de Sincronización**.
_Avoid_: Resumen final, checkout, pantalla de confirmación

**Factura de Proveedor**:
Comprobante de compra del proveedor (electrónico o en documento) adjunto opcionalmente a una **Sesión de Ingreso** como fuente prioritaria de costo unitario e impuesto por producto.
_Avoid_: Remisión, recibo, XML de compra

**Línea de Factura**:
Renglón individual de una **Factura de Proveedor** con descripción, cantidad facturada, costo unitario y tarifa de impuesto que puede vincularse a una **Línea de Ingreso**.
_Avoid_: Ítem de factura, detalle XML

**Empaque Contenedor**:
Presentación mayorista (como caja, display o paca) cuyo código de barras agrupa múltiples unidades de venta (sellos, blísters o unidades individuales) gestionadas en Alegra.
_Avoid_: Caja madre, master pack, bulto

**Regla de Empaque**:
Relación persistida entre el código de barras de un **Empaque Contenedor**, el código de la unidad de venta destino y su factor de conversión (`unitsPerPack`), usada para sumar unidades automáticamente y prorratear costos de factura.
_Avoid_: Factor de caja, conversión UOM, alias de código

**Mapeo de SKU de Proveedor**:
Vínculo persistido entre el código interno de un proveedor en una **Factura de Proveedor** y el código de barras del producto o **Empaque Contenedor**, que automatiza el cruce en futuros pedidos.
_Avoid_: Alias de proveedor, tabla de equivalencias


