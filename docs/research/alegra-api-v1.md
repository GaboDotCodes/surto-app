# Investigación Técnica: Alegra API v1 (Colombia)

> **Fecha de investigación:** 5 de diciembre de 2026  
> **Contexto:** `surto-app` — Droguería y Papelería San Miguel (Colombia, `COP`, inauguración: 12 de diciembre de 2026)  
> **Fuentes:** Exclusivamente documentación oficial de Alegra (`https://developer.alegra.com`, índice oficial para agentes `https://developer.alegra.com/llms.txt` y `https://developer.alegra.com/changelog`).  
> **Nota de rigor:** Donde un campo, enum o regla de validación no apareció verbatim en los fragmentos recuperados de `developer.alegra.com`, se marca explícitamente como **"No verificado en fuente primaria / requiere prueba contra cuenta real"** y se agrega a la lista de pruebas smoke previas a `/to-spec`.

---

## 1. Autenticación Basic Auth, Base URL y Headers

- **Base URL oficial:**
  ```text
  https://api.alegra.com/api/v1
  ```
  *(Fuente: [Alegra API Documentation — Introducción / Referencia](https://developer.alegra.com/reference/items))*
- **Método de autenticación:** HTTP **Basic Access Authentication**.  
  *(Fuente: [Autenticación — Alegra API](https://developer.alegra.com/docs/autenticacion))*
- **Credenciales requeridas:**
  - Correo electrónico de acceso del usuario en Alegra (`ALEGRA_EMAIL`).
  - Token de API generado en la cuenta (`ALEGRA_API_TOKEN`), ubicado en **Configuración > API - Integraciones con otros sistemas**.  
  *(Fuente: [Autenticación — Alegra API](https://developer.alegra.com/docs/autenticacion))*
- **Formato exacto del header `Authorization`:**
  Concatenar correo y token separados por dos puntos (`correo:token`) y codificar en Base64:
  ```http
  Authorization: Basic <Base64("ALEGRA_EMAIL:ALEGRA_API_TOKEN")>
  ```
  Ejemplo oficial de la documentación (`ejemploapi@alegra.com:tokenejemploapi12345`):
  ```http
  Authorization: Basic ZWplbXBsb2FwaUBhbGVncmEuY29tOnRva2VuZWplbXBsb2FwaTEyMzQ1
  ```
  *(Fuente: [Autenticación — Alegra API](https://developer.alegra.com/docs/autenticacion))*
- **Headers HTTP obligatorios:**
  ```http
  Authorization: Basic <base64_credentials>
  Accept: application/json
  Content-Type: application/json
  ```
  *(Nota: `Content-Type: application/json` es obligatorio en peticiones con payload como `POST` y `PUT`.)*  
  *(Fuente: [Autenticación — Alegra API](https://developer.alegra.com/docs/autenticacion))*
- **Error por credenciales inválidas:** HTTP `401 Unauthorized`.  
  *(Fuente: [Autenticación — Alegra API](https://developer.alegra.com/docs/autenticacion))*

---

## 2. Límites de Tasa (Rate Limits)

- **Límite vigente:** **150 peticiones por minuto por usuario**.  
  *(Fuente: [Límite de request — Alegra API](https://developer.alegra.com/docs/limite-de-request))*
- **Headers HTTP de respuesta reales:** Todas las respuestas de la API incluyen:
  | Header | Descripción | Ejemplo |
  | :--- | :--- | :--- |
  | `X-Rate-Limit-Limit` | Límite total de llamadas permitidas en el período actual | `150` |
  | `X-Rate-Limit-Remaining` | Llamadas restantes disponibles antes de reiniciar el período | `50` |
  | `X-Rate-Limit-Reset` | Segundos restantes para que se reinicie la ventana actual | `42` |

  *(Fuente: [Límite de request — Alegra API](https://developer.alegra.com/docs/limite-de-request))*
- **Headers estándar IETF (`RateLimit-*` / `Retry-After`):** No aparecen documentados en `developer.alegra.com/docs/limite-de-request`. El cliente HTTP (`AlegraHttpAdapter`) debe leer los headers `X-Rate-Limit-*` y usar `X-Rate-Limit-Reset` para backoff (manteniendo soporte defensivo opcional para `Retry-After` si algún proxy intermedio lo emitiera).
- **Comportamiento al exceder el límite:** La API bloquea temporalmente las peticiones y responde con **HTTP `429 Too Many Requests`**. Se debe esperar a que expire la ventana actual (`X-Rate-Limit-Reset` segundos) antes de reintentar.  
  *(Fuente: [Límite de request — Alegra API](https://developer.alegra.com/docs/limite-de-request))*
- **Variación por plan o por endpoint:** *No verificado en fuente primaria / requiere prueba contra cuenta real.* La documentación general solo indica el límite global de 150 req/min por usuario y no especifica límites diferenciados por plan o endpoint.

---

## 3. Endpoints y Payloads Requeridos

> **Tip oficial de verificación:** El portal `developer.alegra.com` expone el índice completo en [`https://developer.alegra.com/llms.txt`](https://developer.alegra.com/llms.txt) y permite anexar `.md` a cualquier página de documentación (por ejemplo `https://developer.alegra.com/docs/autenticacion.md` o `https://developer.alegra.com/reference/crear-ajuste-de-inventario.md`) para inspeccionar esquemas en Markdown plano.

### 3.1 Buscar y Listar Ítems — `GET /api/v1/items`

- **Endpoint:** `GET https://api.alegra.com/api/v1/items`  
  *(Fuente: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*
- **Query parameters verificados:**

  | Parámetro | Tipo | Verificación y comportamiento |
  | :--- | :--- | :--- |
  | `start` | `integer` | Desplazamiento (offset) inicial para paginación (ej. `start=20`). |
  | `limit` | `integer` | Cantidad máxima por página. Por defecto `30`. **Límite máximo estricto: `30`** (enviar un valor `> 30` devuelve error). |
  | `query` | `string` | Búsqueda de texto por coincidencia parcial (subcadena) sobre **`name`** y **`reference`** (ej. `query=cuaderno`). |
  | `reference` | `string` | Filtra por código de referencia (SKU). *(Nota en docs: en Costa Rica usa estructura especial. **Requiere prueba contra cuenta real Colombia** para confirmar si hace match exacto o parcial).* |
  | `name` | `string` | Filtra de forma exacta por el nombre del producto o servicio. |
  | `order_field` | `string` | Campo de ordenamiento: `name`, `id`, `reference`, `description`. |
  | `order_direction` | `string` | Dirección: `ASC` (default) o `DESC`. |
  | `metadata` | `boolean` | `true` o `false`. Si es `true`, cambia la estructura de respuesta a `{ "metadata": { "total": N }, "data": [...] }`. |
  | `idWarehouse` | `string` | Filtra ítems disponibles en una bodega específica. |
  | `type` | `string` | Filtra por tipo de ítem (`product` / `simple`, `service`, `kit`, `variantParent`, `variant`). *(Verificar enum exacto en cuenta real: en creación se usa `product`, mientras en referencias de filtrado aparece también `simple`).* |
  | `fields` | `string` | Campos adicionales separados por coma (ej. `itemVariants`, `inventory`, `images`). |
  | `status` | `string` | *No verificado en fuente primaria / requiere prueba contra cuenta real* si `GET /items` acepta `?status=active\|inactive` (está confirmado en `GET /warehouses`, pero no con certeza absoluta en el listado de ítems). |
  | `barcode` | — | **No verificado como query parameter nativo en `developer.alegra.com`.** La lista oficial de query params de `GET /items` no documenta un parámetro `barcode` dedicado. |

  *(Fuentes: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*

- **Ejemplo verificado:**
  ```http
  GET https://api.alegra.com/api/v1/items?query=7702057072018&limit=30&metadata=false
  Accept: application/json
  Authorization: Basic <base64_credentials>
  ```
- **Implicación para Surto:**
  1. Nunca solicitar `limit > 30`.
  2. Guardar el código de barras en `reference`.
  3. Consultar mediante `GET /items?query=<barcode>&limit=30` (y probar en smoke test si `?reference=<barcode>` ofrece filtro exacto más limpio) y aplicar **siempre filtrado exacto normalizado (`trim()`) en backend** sobre `item.reference` (y `customFields` si la cuenta usa campo personalizado de código de barras).

---

### 3.2 Crear Ítem Inventariable — `POST /api/v1/items`

- **Endpoint:** `POST https://api.alegra.com/api/v1/items`  
  *(Fuente: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*
- **Campos principales (requeridos vs. opcionales):**

  | Campo | Tipo | Requerido | Detalles verificados en `developer.alegra.com` |
  | :--- | :--- | :--- | :--- |
  | `name` | `string` | **Sí** | Nombre del producto o servicio. **Longitud máxima: 150 caracteres.** |
  | `price` | `array` \| `number` | **Sí** | Arreglo de objetos `[{ "idPriceList": 1, "price": 12500 }]` o valor numérico directo para precio general. Para listas de tipo `percentage`, `price` puede omitirse. *(Nota: confirmar en cuenta real si `idPriceList` acepta `string` o `number`.)* |
  | `type` | `string` | Opcional (default producto) | Valores enum verificados en `POST /items`: `"product"`, `"service"`, `"kit"`, `"variantParent"`. Para inventario de droguería/papelería usar `"product"`. |
  | `reference` | `string` | Opcional | SKU / código de referencia. **Longitud máxima: 45 caracteres** (suficiente para EAN-13 / UPC-A). |
  | `description` | `string` | Opcional | Descripción del ítem. **Longitud máxima: 500 caracteres.** |
  | `inventory` | `object` | **Sí para productos inventariables** (omitir para servicios) | Contiene `unit`, `unitCost`, `initialQuantity` y arreglo de bodegas (ver detalle crítico abajo). |
  | `tax` | `array` | Opcional | Arreglo de objetos con el ID del impuesto: `[{ "id": "3" }]`. *(Ver nota de Colombia abajo).* |
  | `itemCategory` | `object` | Opcional | Categoría del producto en el catálogo de inventario: `{ "id": "..." }`. |
  | `category` | `object` | Opcional | **Categoría contable** (cuenta de ingresos). Si se omite, Alegra asigna la categoría de ventas por defecto. No confundir con `itemCategory`. |
  | `customFields` | `array` | Opcional | Campos adicionales personalizados: `[{ "id": 4, "value": "7701234567890" }]`. En Alegra / Alegra POS el código de barras suele gestionarse como campo adicional en `customFields`. |
  | `barcode` | — | — | **No verificado en fuente primaria como campo nativo en raíz de `POST /items`.** Requiere prueba contra cuenta real antes de incluirlo en el payload; usar `reference` (y opcionalmente `customFields` si se crea el campo en la cuenta). |

  *(Fuentes: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*

- **Detalle crítico de `inventory` (`warehouse` vs `warehouses`):**
  - En el **request body de `POST /items`** (y `PUT /items/{id}`), la documentación de `developer.alegra.com` especifica la clave **`warehouse` (singular)** como un **array de objetos** (NO un objeto plano único), donde cada elemento tiene:
    - `id` *(requerido)*: ID de la bodega.
    - `initialQuantity` *(requerido)*: cantidad inicial asignada a esa bodega.
    - `minQuantity` *(opcional)*: stock mínimo.
    - `maxQuantity` *(opcional)*: stock máximo.
  - En las **respuestas de la API y webhooks** de Alegra, el campo devuelto aparece en **plural (`warehouses`)**, junto con `availableQuantity`.
  - *Advertencia:* Un ejemplo aislado en la documentación mostró `"warehouses": [...]` también en `POST`. **Se requiere prueba smoke contra la cuenta real** para confirmar si `POST /items` exige `inventory.warehouse` (array) o acepta `inventory.warehouses` (array). En cualquier caso, **es un array de objetos con `initialQuantity`, nunca un objeto `{ "id": "..." }` plano**.
  - Valores permitidos documentados para `inventory.unit`: `unit`, `centimeter`, `meter`, `inch`, `centimeterSquared`, `meterSquared`, `inchSquared`, `mililiter`, `liter`, `gallon`, `gram`, `kilogram`, `ton`, `pound`, `piece`, `service`, `notApplicable`.  
  *(Fuente: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*

- **Comportamiento de `tax` en Colombia (IVA 19%, 5%, Exento 0%, Excluido):**
  - Estructura canónica en `POST /items`: `"tax": [{ "id": "<taxId>" }]`.
  - En Alegra Colombia, tanto los bienes **exentos** (tarifa 0% con derecho a devolución/IVA descontable, Art. 477 ET) como los **excluidos** (no causan IVA) usan `percentage: 0`, pero tienen tratamiento tributario distinto ante la DIAN y en reportes fiscales.
  - **No hardcodear IDs de impuestos:** consultar `GET /taxes` en la cuenta de Droguería y Papelería San Miguel y verificar cómo el contador configuró IVA 19%, IVA 5%, IVA Exento (0%) y Excluido (ya sea un impuesto específico con `percentage: 0` o `"tax": []`).  
  *(Fuentes: [Taxes — Alegra API Reference](https://developer.alegra.com/reference/taxes), [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*

- **Ejemplo JSON de referencia (`POST /api/v1/items`):**
  ```json
  {
    "name": "Acetaminofén 500mg Caja x 10 Tabletas",
    "description": "Analgésico y antipirético presentación caja por 10 tabletas",
    "reference": "7702057072018",
    "type": "product",
    "price": [
      {
        "idPriceList": 1,
        "price": 4500
      }
    ],
    "tax": [
      {
        "id": "3"
      }
    ],
    "inventory": {
      "unit": "unit",
      "unitCost": 2800,
      "initialQuantity": 12,
      "warehouse": [
        {
          "id": "1",
          "initialQuantity": 12
        }
      ]
    }
  }
  ```

---

### 3.3 Actualizar Ítem — `PUT /api/v1/items/{id}`

- **Endpoint:** `PUT https://api.alegra.com/api/v1/items/{id}`  
  *(Fuente: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*
- **Comportamiento parcial vs. total:**
  - Según `developer.alegra.com/reference`, `PUT /items/{id}` permite **actualización parcial**: solo modifica los atributos enviados en el JSON y preserva los campos omitidos.  
  *(Fuente: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*
  - **Precaución con `price`:** Enviar `price` (como número o como arreglo de listas de precios) **reemplaza la configuración de precios del ítem con lo enviado**. Para actualizar el precio de venta de forma segura sin perder listas secundarias (ej. mayoristas), leer primero el ítem con `GET /items/{id}`, modificar únicamente la lista objetivo y enviar el arreglo `price` resultante.
  - **Restricción con ítems inactivos:** Un producto/servicio con `status: "inactive"` **no puede editarse** directamente; si se requiere modificarlo, se debe enviar `"status": "active"` en el mismo `PUT`.  
  *(Fuente: [Items — Alegra API Reference](https://developer.alegra.com/reference/items))*
- **Campos seguros para actualización de metadata y precio:**
  - `name` (`string`, máx. 150 chars)
  - `description` (`string`, máx. 500 chars)
  - `price` (`array` de `{ idPriceList, price }` o `number`)
  - *Verificación pendiente en cuenta real:* Confirmar con una prueba smoke que un `PUT /items/{id}` enviando solo `{ "name", "description", "price" }` no borra `reference`, `tax`, `inventory` ni `itemCategory`.
- **Ejemplo JSON de actualización segura (`PUT /api/v1/items/{id}`):**
  ```json
  {
    "name": "Acetaminofén 500mg Caja x 10 Tabletas",
    "description": "Presentación actualizada caja x 10 tabletas",
    "price": [
      {
        "idPriceList": 1,
        "price": 5000
      }
    ]
  }
  ```

---

### 3.4 Sumar Stock mediante Ajustes de Inventario — `POST /api/v1/inventory-adjustments`

- **Endpoint:** `POST https://api.alegra.com/api/v1/inventory-adjustments`  
  *(Fuentes: [Inventory Adjustments — Alegra API Reference](https://developer.alegra.com/reference/inventory-adjustments), `https://developer.alegra.com/reference/crear-ajuste-de-inventario.md`)*
- **Campos de cabecera verificados en fuente primaria:**

  | Campo | Tipo | Requerido | Descripción verificada |
  | :--- | :--- | :--- | :--- |
  | `date` | `string` (`YYYY-MM-DD`) | **Sí** | Fecha en que se realiza el ajuste de inventario. |
  | `items` | `array<object>` | **Sí** | Lista de ítems inventariables incluidos en el ajuste. |
  | `warehouse` | `object` | Opcional | `{ "id": "<warehouseId>" }`. Si se omite, Alegra aplica el ajuste sobre la bodega principal. |
  | `observations` | `string` | Opcional | Observaciones o motivo del ajuste (**plural `observations`**, no `observation`). |
  | `costCenter` | `object` | Opcional | Centro de costos asociado: `{ "id": "<costCenterId>" }`. |
  | `resolution` | `string` | Opcional | Identificador de la numeración de tipo `"inventoryAdjustment"`. |
  | `prefix` / `number` | `string` / `integer` | Opcional | Permiten indicar prefijo y consecutivo del ajuste si la numeración lo admite. |

  *(Nota verificada: **No existe** un parámetro `type: "in" | "out"` en el nivel raíz del body de `POST /inventory-adjustments`; el tipo `in`/`out` a nivel raíz corresponde a otros recursos como `payments`.)*  
  *(Fuente: [Inventory Adjustments — Alegra API Reference](https://developer.alegra.com/reference/inventory-adjustments))*

- **Campos dentro de cada objeto del array `items`:**
  - `id` (`string`, **requerido**): ID del ítem en Alegra (UUID v7 o numérico en string).
  - `quantity` (`number`, **requerido**): cantidad de unidades a ajustar.
  - `type` (`string`): dirección del movimiento por línea — `"in"` (entrada/incremento) o `"out"` (salida/disminución).
  - `unitCost` (`number`): costo unitario asociado al movimiento.
  - **⚠️ Verificación obligatoria en fuente primaria `.md` / cuenta real:** En los fragmentos recuperados no se obtuvo el esquema OpenAPI línea por línea del sub-objeto `items[]` de `crear-ajuste-de-inventario.md`, y aparecieron referencias mixtas entre `unitCost` y `price` (así como si `unitCost` es obligatorio en `type: "in"` y si `unitCost: 0` pasa validación HTTP 400). **Antes de congelar el contrato en `/to-spec`, inspeccionar `https://developer.alegra.com/reference/crear-ajuste-de-inventario.md` y ejecutar un `POST /inventory-adjustments` de prueba con un ítem de test en la cuenta real.**

- **Impacto contable verificado en ajustes positivos (`type: "in"`):**
  - Alegra valora el inventario por **costo promedio ponderado**. Enviar `unitCost` arbitrario (por ejemplo `0`) en ajustes de entrada altera el costo promedio del ítem y distorsiona los reportes contables de Costo de Mercancía Vendida (CMV).  
  *(Fuente: [Inventory Adjustments — Alegra API Reference](https://developer.alegra.com/reference/inventory-adjustments))*
  - **Recomendación para Surto:** Al generar un ajuste `"in"` para un ítem existente, si el operador no ingresó un costo de compra nuevo, pre-poblar `unitCost` con el `inventory.unitCost` actual del ítem consultado en Alegra en lugar de enviar `0`.

- **Ejemplo JSON de referencia (`POST /api/v1/inventory-adjustments` — sujeto a prueba smoke del sub-objeto `items[]`):**
  ```json
  {
    "date": "2026-12-12",
    "warehouse": {
      "id": "1"
    },
    "observations": "Ingreso pedido #12 - Surto",
    "items": [
      {
        "id": "01959152-fe97-7a6e-a2d5-c0c63e82f80a",
        "type": "in",
        "quantity": 10,
        "unitCost": 2800
      }
    ]
  }
  ```

---

### 3.5 Catálogos de Configuración

#### A. Bodegas — `GET /api/v1/warehouses`
- **Endpoint:** `GET https://api.alegra.com/api/v1/warehouses` (y `GET /api/v1/warehouses/{id}`).  
  *(Fuente: [Warehouses — Alegra API Reference](https://developer.alegra.com/reference/warehouses))*
- **Query parameters verificados:** `start`, `limit` (máx. 30), `metadata` (`true`/`false`), `name`, `status` (`active` | `inactive`), `order_field` (`name`, `id`), `order_direction` (`ASC`, `DESC`), `fields` (`editable`, `deletable`).
- **Estructura de respuesta verificada:**
  ```json
  [
    {
      "id": "1",
      "name": "Principal",
      "description": "Bodega principal de la empresa",
      "address": "Calle 123 #45-67",
      "status": "active",
      "costCenter": {
        "id": "2"
      }
    }
  ]
  ```
- **Nota sobre `isDefault`:** El campo `isDefault` (`boolean`) está documentado en objetos `warehouse` embebidos dentro de documentos (facturas/ajustes), pero en el listado directo `GET /warehouses` su presencia no es consistente en los ejemplos oficiales (y una referencia aislada mencionó `def`). *No verificado en fuente primaria si `GET /warehouses` siempre incluye `isDefault` — verificar en cuenta real* y permitir seleccionar/configurar `ALEGRA_DEFAULT_WAREHOUSE_ID` explícitamente.

#### B. Listas de Precios — `GET /api/v1/price-lists`
- **Endpoint:** `GET https://api.alegra.com/api/v1/price-lists` (y `GET /api/v1/price-lists/{id}`).  
  *(Fuente: [Price Lists — Alegra API Reference](https://developer.alegra.com/reference/price-lists))*
- **Query parameters verificados:** `fields` (`editable`, `deletable`). *(Verificar en cuenta real soporte de `start`/`limit`/`metadata` si la cuenta tiene muchas listas).*
- **Estructura de respuesta verificada:**
  ```json
  [
    {
      "id": "1",
      "name": "General",
      "description": "Lista de precios general",
      "status": "active",
      "type": "amount",
      "percentage": null
    },
    {
      "id": "2",
      "name": "Mayoristas",
      "description": "Descuento por porcentaje",
      "status": "active",
      "type": "percentage",
      "percentage": 15.0
    }
  ]
  ```
- **Campos verificados:** `id` (`string`), `name` (`string`, máx. 90 chars; la lista `"General"` suele tener `id: "1"`), `description` (`string`), `status` (`"active"` | `"inactive"`), `type` (`"amount"` | `"percentage"`), `percentage` (`number`, requerido cuando `type === "percentage"`). Con `fields=editable,deletable`: `editable`, `deletable`.  
  *(Fuente: [Price Lists — Alegra API Reference](https://developer.alegra.com/reference/price-lists))*

#### C. Impuestos — `GET /api/v1/taxes`
- **Endpoint:** `GET https://api.alegra.com/api/v1/taxes` (y `GET /api/v1/taxes/{id}`).  
  *(Fuente: [Taxes — Alegra API Reference](https://developer.alegra.com/reference/taxes))*
- **Query parameters verificados:** `fields` (`idGlobal`, `categories`).
- **Estructura de respuesta verificada (Colombia):**
  ```json
  [
    {
      "id": "3",
      "name": "IVA",
      "percentage": 19,
      "type": "IVA",
      "description": "Impuesto sobre el Valor Agregado",
      "status": "active",
      "deductible": true
    }
  ]
  ```
- **Campos verificados:** `id` (`string`), `name` (`string`), `percentage` (`number` — *verificar en cuenta real si Alegra serializa `percentage` como `number` o `string` numérico tipo `"19.00"`, y usar coerción segura en Zod*), `type` (`string`, ej. `"IVA"`), `description` (`string`), `status` (`"active"` | `"inactive"`), `deductible` (`boolean`). Con `fields=idGlobal,categories`: `idGlobal`, `categories`.  
  *(Fuente: [Taxes — Alegra API Reference](https://developer.alegra.com/reference/taxes))*

---

## 4. Formato Actual de los IDs (Migración a UUID v7)

Según el changelog oficial de Alegra ([`https://developer.alegra.com/changelog`](https://developer.alegra.com/changelog)), la migración de identificadores numéricos a **UUID v7** (`VARCHAR(36)`, 36 caracteres, ej. `01959152-fe97-7a6e-a2d5-c0c63e82f80a`) se ejecutó de forma escalonada:

| Fase / Recurso | Fecha oficial | Comportamiento |
| :--- | :--- | :--- |
| **Fase 1 — Estandarización global a `string`** | Enero de 2025 | Todos los IDs de la API se tiparon como `VARCHAR(36)` (`string`), manteniendo valores numéricos previos como texto (ej. `"1"`). |
| **Ajustes de inventario (`inventory-adjustments`)** | **10 de mayo de 2025** | Nuevos ajustes creados desde esta fecha devuelven `id` en formato UUID v7. |
| **Bodegas (`warehouses`)** | **10 de febrero de 2026** | Nuevas bodegas creadas desde esta fecha devuelven `id` en formato UUID v7. |
| **Vendedores (`sellers`)** | **30 de abril de 2026** | Nuevos vendedores devuelven `id` en formato UUID v7. |
| **Cotizaciones y Remisiones** | 2026 | Migrados a UUID v7 durante 2026. |
| **Ítems (`items`)** | **21 de septiembre de 2026** | Todos los nuevos ítems creados a partir de esta fecha devuelven `id` en formato UUID v7 (los ítems creados antes conservan su ID numérico como `string`). |
| **Listas de precios (`price-lists`) e Impuestos (`taxes`)** | *Sin fecha específica recuperada en changelog* | Pueden devolver IDs numéricos como `string` (`"1"`, `"3"`) o migrar a UUID v7 en el futuro. |

*(Fuente: [Changelog — Alegra API](https://developer.alegra.com/changelog))*

**Regla estricta para `surto-app` (Zod + SQLite):**
- **Todos** los IDs provenientes de Alegra (`alegraItemId`, `warehouseId`, `priceListId`, `taxId`, `inventoryAdjustmentId`) deben modelarse como **`string`** (`z.string().min(1)` o `z.union([z.string(), z.number()]).transform(String)` en lectura defensiva de respuestas).
- **Nunca** validar con `z.number()`, `parseInt()` ni restringir estrictamente a `z.string().uuid()`, porque en una misma cuenta coexistirán IDs legacy numéricos en string (ej. bodega principal `"1"`, lista general `"1"`) junto con UUID v7 de 36 caracteres (todos los ítems y ajustes creados por Surto en diciembre de 2026).

---

## 5. Discrepancias Detectadas vs `docs/03-alegra-and-enrichment.md`

Contraste punto por punto de los supuestos actuales de [`docs/03-alegra-and-enrichment.md`](../03-alegra-and-enrichment.md) contra las fuentes primarias de `developer.alegra.com`:

### A. Supuestos Incorrectos (Críticos — corregir antes de `/to-spec`)

1. **`POST /items` → `inventory.warehouse` NO es un objeto plano, es un array de objetos:**
   - *En `docs/03` (línea 42):* `"warehouse": { "id": "<DEFAULT_WAREHOUSE_ID>" }`
   - *En `developer.alegra.com`:* En el request body es un **array de objetos** `"warehouse": [{ "id": "...", "initialQuantity": 1 }]` (y en respuestas de Alegra se devuelve en plural `inventory.warehouses`).
2. **`POST /items` → `tax` NO es un array de IDs primitivos, es un array de objetos `{ id }`:**
   - *En `docs/03` (línea 35):* `"tax": [defaultTaxId]`
   - *En `developer.alegra.com`:* El esquema oficial documenta un arreglo de objetos `"tax": [{ "id": "<taxId>" }]`.
3. **`POST /inventory-adjustments` → El campo de notas es `observations` (plural), NO `observation`:**
   - *En `docs/03` (líneas 47–48):* `observation: "Ingreso pedido #12 - Surto"`
   - *En `developer.alegra.com`:* El atributo documentado es `observations` (plural).
4. **`POST /inventory-adjustments` → `items[]` usa `type` (`"in" | "out"`) y `unitCost`, NO `{ id, quantity, price }`:**
   - *En `docs/03` (línea 47):* `items` con `{ id, quantity, price }` (sin indicar `type`).
   - *En `developer.alegra.com`:* El movimiento requiere costo unitario (`unitCost`) y sentido de movimiento (`type: "in" | "out"`), sujeto a validación final del sub-esquema exacto en cuenta real / `crear-ajuste-de-inventario.md`.
5. **`POST /items` → `barcode` NO está documentado como campo raíz nativo:**
   - *En `docs/03` (línea 32):* sugiere enviar `barcode` en el objeto raíz de `POST /items`.
   - *En `developer.alegra.com`:* `reference` es el campo nativo de código/SKU (máx. 45 chars); el código de barras en Alegra/POS se maneja mediante `customFields` (`[{ id, value }]`).

### B. Supuestos Incompletos o Riesgos Operativos a Incorporar

1. **Riesgo contable de `unitCost: 0` (promedio ponderado):** `docs/03` fija `"unitCost": 0` por defecto al crear ítems. En Alegra el inventario usa promedio ponderado: registrar entradas repetidas con costo `0` corrompe la valoración del inventario y el CMV. Al crear ajustes `"in"` para productos existentes, reutilizar el `inventory.unitCost` vigente del producto en Alegra si no se captura costo de compra.
2. **UUID v7 también aplica a `warehouses` y `inventory-adjustments`:** `docs/03` solo advertía sobre UUID v7 en `items`. `inventory-adjustments` usa UUID v7 desde el 10 de mayo de 2025 y `warehouses` desde el 10 de febrero de 2026. Todos los IDs de Alegra deben tiparse como `string`.
3. **`PUT /items/{id}` con ítems inactivos y reemplazo de `price`:** `docs/03` no contemplaba que un ítem `inactive` rechaza ediciones salvo que se envíe `"status": "active"`, ni que enviar `price` en `PUT` reemplaza el arreglo de listas de precios del producto.
4. **Parámetros adicionales en `GET /items`:** `docs/03` solo citaba `query` y `limit`. También existen `reference`, `name`, `idWarehouse`, `metadata`, `order_field`, `order_direction`, `fields`. Conviene probar `?reference=<barcode>` en cuenta real como búsqueda más precisa, manteniendo siempre el match exacto en backend.
5. **IVA Colombia (Exento 0% vs Excluido vs 19% / 5%):** `docs/03` solo prevé una variable `ALEGRA_DEFAULT_TAX_ID`. Para una droguería y papelería colombiana conviene mapear explícitamente desde `GET /taxes` los perfiles fiscales reales (ej. papelería IVA 19%, medicamentos excluidos/exentos 0% según configuración DIAN de la cuenta).
6. **Diferencia `itemCategory` vs `category`:** `itemCategory` asigna categoría de inventario; `category` asigna cuenta contable de ventas.

### C. Supuestos Verificados como Correctos

- Base URL `https://api.alegra.com/api/v1` y autenticación HTTP Basic Auth `base64(email:token)`.
- `GET /items` tiene `limit` máximo de `30` (error si se envía `> 30`).
- `GET /items` no tiene parámetro `barcode` nativo documentado; `query` busca subcadena en `name` y `reference`, por lo que el filtrado exacto en backend es obligatorio.
- Rate limit de **150 req/min por usuario**, headers `X-Rate-Limit-Limit`, `X-Rate-Limit-Remaining`, `X-Rate-Limit-Reset`, y respuesta HTTP `429`.
- IDs de ítems nuevos en formato UUID v7 de 36 caracteres desde el 21 de septiembre de 2026.
- Estrategia de bootstrap consultando `GET /warehouses`, `GET /price-lists` y `GET /taxes`.

---

## 6. Checklist de Pruebas Smoke contra Cuenta Real (Antes de Congelar `/to-spec`)

Antes de escribir los contratos finales de `AlegraHttpAdapter` y los schemas Zod, ejecutar 6 llamadas `curl` de verificación contra la cuenta real de **Droguería y Papelería San Miguel** (o cuenta de prueba Colombia) y revisar los `.md` oficiales en `developer.alegra.com`:

1. `GET /warehouses`, `GET /price-lists`, `GET /taxes`: confirmar tipos exactos (`string` vs `number` en `percentage`, presencia o ausencia de `isDefault` en bodegas, e IDs reales de IVA 19% / Exento / Excluido).
2. `GET /items?reference=<sku>&limit=30` vs `GET /items?query=<sku>&limit=30`: confirmar si `reference` filtra de forma exacta en Colombia y si `status=active` es aceptado.
3. `POST /items` con un ítem de prueba: confirmar si acepta `inventory.warehouse: [{ id, initialQuantity }]` (singular array) o `inventory.warehouses`, si `idPriceList` exige `number` o acepta `string`, y si `barcode` en raíz es ignorado/rechazado.
4. `PUT /items/{id}` enviando solo `{ "name", "description", "price" }`: confirmar que no borra `reference`, `tax` ni `inventory`.
5. `POST /inventory-adjustments` (contrastando con `https://developer.alegra.com/reference/crear-ajuste-de-inventario.md`): confirmar nombres y valores exactos dentro de `items[]` (`type: "in"`, `unitCost` vs `price`, comportamiento cuando `unitCost` es `0` u omitido).
6. Limpiar/inactivar el ítem y ajuste de prueba tras verificar las respuestas JSON reales.
