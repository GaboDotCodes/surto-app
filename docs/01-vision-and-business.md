# 01. Visión del Producto y Contexto de Negocio

## 1. Contexto del Negocio
- **Negocio:** **Droguería y Papelería San Miguel** (Colombia).
- **Fecha clave:** Inauguración el **12 de diciembre de 2026**.
- **Situación actual:** Negocio nuevo iniciando operación y carga inicial de inventario/pedidos en **Alegra**.
- **Implicación técnica crítica:** Necesitamos un sistema **extremadamente rápido, confiable y pragmático** desde el día 1. En una droguería y papelería los pedidos traen decenas o cientos de referencias distintas (medicamentos OTC, aseo personal, cuadernos, lapiceros, cosméticos, etc.) con códigos de barras EAN-13 (muchos con prefijo `770` de Colombia) o UPC. Cada segundo ahorrado por producto significa horas ahorradas al recibir mercancía.

---

## 2. Visión de la Plataforma (`Surto`)
Crear una **suite local y extensible de addons y utilidades para Alegra**:
- **Local-first:** Corre en la máquina local del negocio (vía Docker Compose con un solo script).
- **Sin autenticación de usuarios:** Acceso directo en red local/localhost; las credenciales de Alegra viven únicamente en variables de entorno del backend (`.env`).
- **Arquitectura modular para addons:** El primer addon resuelve la carga de pedidos por código de barras, pero la estructura (shell de navegación, registro de addons, cliente Alegra compartido, persistencia local) debe permitir añadir futuros addons fácilmente (ej. generador de etiquetas de precios, auditoría de inventario, comparador de costos de proveedores, alertas de stock bajo).

---

## 3. Addon #1: Carga Rápida de Pedidos (`order-intake`)

### Objetivo Principal
Permitir que al recibir un pedido de un proveedor, el usuario tome el lector de código de barras (pistola USB/Bluetooth o entrada manual), escanee cada unidad física del pedido y actualice o cree los productos en Alegra con mínima fricción y máxima velocidad.

### Flujo Base de Escaneo
1. **Inicio de sesión de pedido:** El usuario abre una nueva sesión de carga (opcionalmente nombra el pedido/proveedor, ej. *"Pedido Coopidrogas 08-Dic"*). La sesión se persiste localmente para no perder progreso si se recarga el navegador.
2. **Escaneo de código de barras (`barcode`):**
   - El sistema busca si el código ya fue escaneado en la **sesión actual**:
     - **Si YA está en la sesión actual:** **NO vuelve a consultar el API de Alegra.** Simplemente incrementa en `+1` la cantidad escaneada de esa referencia en el acto (latencia `0 ms`).
     - **Si NO está en la sesión actual:** Consulta en Alegra si existe un producto cuya referencia (código de barras) coincida.
3. **Ajuste manual de cantidad:**
   - Para cualquier referencia escaneada en la sesión, el usuario puede editar manualmente la cantidad (ej. teclear `24` en vez de escanear 24 veces una caja de lapiceros) o usar botones `+ / -`.

### Caso A: El producto YA EXISTE en Alegra
- Muestra los datos actuales de Alegra (nombre, referencia, stock actual, precio de venta actual).
- Suma la cantidad escaneada al inventario (o acumula el delta para sincronizar mediante ajuste de inventario en Alegra).
- **Toggle en UI: "Enriquecer/verificar productos existentes en internet" (ON / OFF):**
  - **OFF (default más rápido):** No hace búsquedas en internet para productos existentes; solo gestiona la cantidad.
  - **ON:** Consulta internet para ese código de barras en segundo plano:
    - **Sugerencia de corrección de metadata:** Solo sugiere actualizar título/presentación/descripción si detecta **información errónea o divergencia significativa** respecto a lo guardado en Alegra (ej. el título difiere mucho o está incompleto/mal escrito).
    - **Sugerencia de precio de mercado:** **Siempre** muestra el precio promedio sugerido del mercado encontrado en internet para que el usuario decida si actualiza el precio de venta en Alegra.

### Caso B: El producto NO EXISTE en Alegra
- El sistema busca automáticamente el código de barras en internet para extraer la metadata necesaria para crearlo en Alegra:
  - **Título / Nombre del producto**
  - **Presentación** (ej. *"Caja x 12 tabletas"*, *"Frasco x 120 ml"*, *"Cuaderno 100 hojas cuadriculado"*)
  - **Descripción**
  - **Precio de venta promedio sugerido del mercado** (idealmente con rango min/max y fuentes en COP)
  - **Foto de la presentación** (URL verificada o descargada lista para previsualización/carga)
- Si internet no devuelve resultados (común en papelería genérica o marcas locales), permite completar los datos mínimos manualmente sin bloquear el resto del pedido.

---

## 4. Modos de Operación en la UI

### Modo 1: Asistido (Control paso a paso)
- Ideal cuando se reciben pocos productos nuevos o se quiere revisar precio/foto mientras se escanea.
- Muestra el último producto escaneado destacado en panel de detalle/edición rápida, mientras la lista del pedido se actualiza a la par.
- Aun en este modo, el lector nunca debe perder un escaneo si el usuario escanea otro código mientras carga la metadata.

### Modo 2: Auto (Escaneo en serie a máxima velocidad)
- Toggle/selector visible en la UI: **Modo Auto**.
- Pensado para escanear decenas o cientos de unidades seguidas **sin detenerse a revisar nada**.
- **Regla de oro de UX (No bloqueante):**
  - Escanear la referencia `N+1` **NUNCA** debe esperar a que terminen las peticiones de red (Alegra o internet) de la referencia `N`.
  - Cada escaneo entra instantáneamente a una cola local optimista (feedback visual + sonido corto de confirmación).
- **Comportamiento automático en segundo plano:**
  - Verifica si la referencia existe en Alegra.
  - Si existe: encola/actualiza la cantidad con lo escaneado (respetando consolidación si el usuario escanea varias veces el mismo código).
  - Si no existe: crea la referencia en Alegra con los datos básicos automáticamente (o la deja lista con borrador enriquecido auto-creado según política de seguridad configurable, asegurando que el stock y la referencia queden registrados) y encola la búsqueda de metadata en internet.
- **Revisión al final de la sesión:**
  - Al terminar de escanear todo el pedido, el usuario pasa a una **pantalla/vista de Revisión Final de Sesión** donde ve:
    - Resumen de ítems actualizados (cantidad sumada).
    - Ítems nuevos creados/pendientes con su metadata encontrada (título, presentación, foto, precio sugerido) para aprobar, ajustar precio/costo o corregir en lote.
    - Alertas de productos existentes con discrepancias o sugerencias de actualización de precio (si el toggle de verificación web estuvo activo).
    - Ítems con error de red o no encontrados en internet para reintento o edición rápida.

---

## 5. Criterios de Éxito para el Lanzamiento (Antes del 12 de Dic)
1. Levantar todo el sistema en local con **un solo comando/script**.
2. Escanear 20 códigos seguidos en Modo Auto en < 15 segundos sin perder ni un solo código ni congelar la UI.
3. Volver a escanear un código repetido suma `+1` instantáneamente sin disparar una nueva consulta a Alegra.
4. Sincronización real verificada contra la cuenta de Alegra de Droguería y Papelería San Miguel (búsqueda por referencia, ajuste de cantidad en inventario y creación de producto nuevo).
5. Enriquecimiento web funcional para códigos reales de droguería/papelería en Colombia con fallback gracioso cuando no haya coincidencia.
