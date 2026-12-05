# 03. Integración con Alegra API v1, Escaneo No Bloqueante y Enriquecimiento Web

Este documento recopila los detalles técnicos críticos y "gotchas" iniciales para evitar sorpresas durante la implementación.

> **Nota de verificación:** Antes de congelar contratos en `/to-spec`, valida los detalles exactos de endpoints, payloads y límites vigentes de **Alegra API v1** (especialmente `POST /inventory-adjustments`, búsqueda por `reference`/`barcode`, campos de `items` e impuestos en Colombia) y del proveedor de búsqueda web usando **`/research`** contra documentación oficial (fuentes primarias).

---

## 1. Alegra API v1 — Reglas y Hallazgos Clave

### Autenticación
- **Método:** HTTP Basic Auth.
- **Header:** `Authorization: Basic <base64(ALEGRA_EMAIL:ALEGRA_API_TOKEN)>`.
- **Base URL:** `https://api.alegra.com/api/v1`
- **Seguridad:** Solo vive en el backend (`apps/api`) mediante variables de entorno. Nunca se envía ni expone al navegador.

### Detalles Críticos de Endpoints de Productos (`items`)
1. **IDs son `string` (UUID v7):** Desde septiembre de 2026, los nuevos ítems creados en Alegra devuelven IDs en formato UUID v7 (36 caracteres, ej. `01959152-fe97-7a6e-a2d5-c0c63e82f80a`), mientras ítems antiguos pueden ser numéricos como string. **Siempre tipar `alegraId` como `string`**.
2. **Búsqueda por Código de Barras / Referencia:**
   - Endpoint: `GET /api/v1/items?query=<barcode>&limit=30`
   - **Gotcha:** Alegra API v1 **no tiene un parámetro `barcode` dedicado** en `GET /items`; `query` hace búsqueda por subcadena en `name` y `reference`.
   - **Convención del negocio:** Guardar el código de barras en el campo **`reference`** (y opcionalmente también en `barcode` si la cuenta lo habilita).
   - **Filtrado exacto obligatorio en el backend:** Dado que `query` retorna coincidencias parciales, el adaptador debe validar coincidencia exacta normalizada (`trim()`):
     ```ts
     item.reference?.trim() === barcode || item.barcode?.trim() === barcode
     ```
   - **Paginación:** `limit` máximo es `30` (enviar `> 30` devuelve error).
3. **Creación de un Ítem Inventariable (`POST /api/v1/items`):**
   - Campos clave:
     - `name`: Nombre + presentación limpia (ej. `"Acetaminofén 500mg Caja x 10 Tabletas"`).
     - `reference`: Código de barras escaneado.
     - `barcode`: Código de barras escaneado (opcional según respuesta de la cuenta).
     - `description`: Descripción / detalles de presentación.
     - `price`: `[{ idPriceList: defaultPriceListId, price: salePrice }]`
     - `tax`: `[defaultTaxId]` (si aplica; en droguería muchos medicamentos son exentos de IVA y papelería lleva 19% → configurar defaults en `.env` y permitir ajuste en revisión).
     - `inventory`:
       ```json
       {
         "unit": "unit",
         "unitCost": 0,
         "initialQuantity": 1,
         "warehouse": { "id": "<DEFAULT_WAREHOUSE_ID>" }
       }
       ```
   - **Bootstrap de configuración:** Al arrancar (o en pantalla de configuración inicial), consultar `GET /warehouses`, `GET /price-lists` y `GET /taxes` para conocer los IDs reales de la cuenta de **Droguería y Papelería San Miguel** sin hardcodearlos.
4. **Sumar Cantidad al Inventario (`POST /api/v1/inventory-adjustments`):**
   - En Alegra, incrementar stock de productos ya existentes se registra mediante **Ajustes de Inventario** (`POST /api/v1/inventory-adjustments`), que acepta un **array `items`** con `{ id, quantity, price }` (costo unitario) y `warehouse: { id }`, `date`, `observation`.
   - **Gran ventaja:** Permite actualizar el stock de varios productos existentes de un pedido en un solo ajuste documentado (ej. `observation: "Ingreso pedido #12 - Surto"`) o incrementalmente con control de deltas sincronizados (`syncedQuantity` vs `scannedQuantity`).
   - **Actualización de metadata/precio (`PUT /api/v1/items/{id}`):** Se usa solo cuando el usuario aprueba actualizar título, descripción o precio de venta de un producto existente.
5. **Rate Limits de Alegra:**
   - Límite por ventana: **150 requests** (informado en headers `X-Rate-Limit-Limit`, `X-Rate-Limit-Remaining`, `X-Rate-Limit-Reset`).
   - **Mitigación obligatoria en `AlegraHttpAdapter`:**
     - Cola interna con concurrencia controlada (ej. máx 3-4 peticiones simultáneas).
     - Lectura de headers `X-Rate-Limit-Remaining`; si baja de un umbral seguro (ej. `< 10`), aplicar throttling automático respetando `X-Rate-Limit-Reset`.
     - Reintento exponencial ante HTTP `429` o errores transitorios `5xx`.

---

## 2. Arquitectura del Escaneo Ultra-Rápido y No Bloqueante

### Captura desde Pistola de Código de Barras (Keyboard Wedge)
Las pistolas USB/Bluetooth actúan como un teclado rápido que escribe los dígitos en < 50-100 ms y envía `Enter`.
- Composable dedicado en frontend: `useBarcodeScannerListener`.
- Funciona tanto si el cursor está en el input de escaneo como globalmente cuando ningún otro campo de edición de texto está enfocado (para que el usuario no tenga que hacer clic en el input antes de cada escaneo).
- Feedback sensorial inmediato: **beep corto de éxito** (Web Audio API, sin archivos externos) para escaneo aceptado, doble beep sutil para producto repetido `+1`, tono distinto si ocurre un error de formato.

### Deduplicación en Sesión (Cero Consultas Repetidas a Alegra)
```text
Usuario escanea BARCODE
   │
   ├── ¿BARCODE ya existe en la sesión actual?
   │      ├── SÍ → Incrementa scannedQuantity += 1 localmente (0 ms)
   │      │        Encola solo actualización de delta de cantidad si ya fue sincronizado.
   │      │        NO vuelve a consultar GET /items en Alegra.
   │      │        NO vuelve a buscar en internet.
   │      │
   │      └── NO → Crea registro SessionItem en estado "queued" al instante (0 ms)
   │               Retorna control inmediato al lector para el siguiente escaneo.
   │               Worker en background procesa el job:
   │                 1. Busca en caché local / Alegra GET /items?query=BARCODE
   │                 2. Emite evento SSE con resultado (found | not_found)
   │                 3. Dispara siguiente paso según modo (Asistido / Auto) y toggle web
```

### Comportamiento en Modo Auto vs Modo Asistido

| Aspecto | Modo Asistido | Modo Auto (Escaneo en Serie) |
| :--- | :--- | :--- |
| **Velocidad de escaneo** | No bloquea; el siguiente código siempre se acepta | Máxima velocidad; foco fijo en escaneo, lista compacta en vivo |
| **Producto existente** | Muestra tarjeta actual + suma `+1` (edición manual inmediata) | Suma `+1` y agenda sincronización de cantidad automáticamente |
| **Producto NO existente** | Busca en internet y muestra borrador para confirmar/crear | Crea referencia básica automática en Alegra (o crea borrador + auto-crea con defaults seguros) y encola enriquecimiento web para revisión final |
| **Revisión de metadata** | Opcional en vivo durante el escaneo | Diferida completamente a la pantalla de **Revisión Final de Sesión** |
| **Manejo de duplicados en Modo Auto** | Suma `+1` sin consultar Alegra | Suma `+1` sin consultar Alegra; si el ítem todavía está creándose en cola, acumula el delta y lo aplica al finalizar la creación (evita condiciones de carrera!) |

> **Nota importante sobre condiciones de carrera en Modo Auto:**
> Si el usuario escanea un producto nuevo 3 veces en 2 segundos mientras aún se está consultando Alegra, el worker debe **consolidar por `(sessionId, barcode)`**: solo corre UNA búsqueda en Alegra y UNA creación, usando la `scannedQuantity` actual consolidada en SQLite (o aplicando la diferencia `scannedQuantity - syncedQuantity` al terminar).

---

## 3. Pipeline de Enriquecimiento en Internet y Sugerencia de Precios

### Estrategia por Capas (Plug-and-Play vía `ProductLookupPort`)
En Colombia (droguería y papelería), ninguna base de datos gratuita de códigos de barras tiene el 100% de los productos (especialmente papelería nacional o medicamentos colombianos con EAN `770...`). Por eso el adaptador debe ser un **pipeline en cascada (Composite Adapter)**:

1. **Nivel 0 — Caché Local (SQLite `product_lookup_cache`):**
   - Si ya buscamos ese código de barras en los últimos 7 días, devolver instantáneamente (0 ms, $0 costo).
2. **Nivel 1 — Bases de Datos Estructuradas Gratuitas (rápidas):**
   - OpenFoodFacts / OpenBeautyFacts / OpenProductsFacts (muy útiles para cuidado personal, suplementos, bebidas y aseo de droguería).
   - UPCitemdb (tier gratuito/fallback).
3. **Nivel 2 — Búsqueda Web Especializada en Colombia (la de mayor cobertura para droguería y papelería):**
   - Proveedor configurable vía `.env` (ej. **Serper.dev**, **Brave Search API** o **Tavily** — todos tienen tier gratuito/económico y devuelven JSON limpio con snippets, precios de e-commerce y thumbnails).
   - Query optimizada para Colombia (`gl=co`, `hl=es`): buscar `<barcode>` en sitios colombianos (droguerías: La Rebaja, Cruz Verde, Farmatodo, Locatel, Droguerías Cafam; papelerías: Panamericana, MercadoLibre Colombia, Éxito, Falabella).
   - Extraer:
     - **Título y presentación** (normalizados; opcionalmente asistido por un LLM ligero tipo Gemini Flash / OpenAI mini vía API si está configurada `LLM_API_KEY`, o parser heurístico determinista si no hay LLM).
     - **Descripción breve.**
     - **Precios encontrados en COP** → calcular **precio promedio sugerido**, **mínimo**, **máximo** y **cantidad de fuentes** (descartando outliers extremos).
     - **Imagen de presentación:** URL válida (verificada con `HEAD` o descargada localmente para previsualización).

### Regla para Productos Existentes (cuando el Toggle Web está ON)
Cuando un producto **ya existe en Alegra** y el usuario activó el toggle de verificación web:
1. **Precio promedio de mercado:** **SIEMPRE** mostrarlo junto al precio actual de Alegra (con diferencia porcentual ej. `Alegra: $8.500 vs Mercado: $10.200 (+20%)`) y botón rápido de "Aplicar precio sugerido".
2. **Sugerencia de actualización de metadata (solo si hay error / gran divergencia):**
   - Calcular similitud normalizada (ej. similitud de tokens / Jaccard + Levenshtein sobre strings sin tildes ni puntuación) entre `alegraItem.name` y `internetProduct.title`.
   - **Solo marcar `hasMetadataWarning = true`** cuando:
     - La similitud de título esté por debajo de un umbral configurable (ej. `< 0.45`), O
     - El nombre en Alegra sea genérico/placeholder (ej. `"Producto sin nombre"`, igual al código de barras, o `< 5` caracteres), O
     - Falte descripción/presentación relevante.
   - Si el título en Alegra ya coincide razonablemente con el de internet, **NO molestar al usuario con sugerencias innecesarias de texto**; mostrar solo el precio sugerido.

---

## 4. Variables de Entorno Previstas (`.env.example`)

```env
# --- Alegra API (Requerido) ---
ALEGRA_EMAIL=tu-correo@ejemplo.com
ALEGRA_API_TOKEN=tu-api-token-de-alegra
ALEGRA_DEFAULT_WAREHOUSE_ID=1
ALEGRA_DEFAULT_PRICE_LIST_ID=1
ALEGRA_DEFAULT_TAX_ID=

# --- Enriquecimiento Web (Opcional en Fase 1, Recomendado para Fase 4) ---
SEARCH_PROVIDER=serper          # serper | brave | tavily | mock
SEARCH_API_KEY=
LLM_PROVIDER=none               # none | gemini | openai
LLM_API_KEY=

# --- Servidor Local ---
API_PORT=3001
WEB_PORT=5173
DATABASE_PATH=/app/data/surto.db
```
