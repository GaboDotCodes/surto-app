# Investigación Técnica: Búsqueda de Códigos de Barras (EAN-13 `770...` / UPC), Precios en Colombia y Extracción Web

- **Fecha de investigación:** 2026-12-05
- **Contexto:** `surto-app` (Addon #1 `order-intake`) para **Droguería y Papelería San Miguel** (Colombia, moneda `COP`, operación 100% local en Docker Compose, inauguración: 12 de diciembre de 2026).
- **Alcance:** Evaluación contra fuentes primarias de:
  1. Bases abiertas de productos (Open Food/Beauty/Products Facts, GS1 Colombia / Verified by GS1, UPCitemdb).
  2. APIs programáticas de búsqueda web con localización Colombia (Serper.dev, Brave Search API, Tavily).
  3. Stack self-hosted open source (SearXNG + Firecrawl self-hosted + alternativas livianas como Crawl4AI y fetch/JSON-LD nativo).
  4. Recomendación arquitectónica y contraste contra [docs/03-alegra-and-enrichment.md](../03-alegra-and-enrichment.md).

---

## 1. Bases Abiertas de Códigos de Barras (Open*Facts, GS1 y UPCitemdb)

### 1.1 Open Food Facts / Open Beauty Facts / Open Products Facts

Los tres proyectos comparten la misma plataforma técnica (*Product Opener*) y estructura de API REST ([Open Food Facts Server API Docs](https://openfoodfacts.github.io/openfoodfacts-server/api/)).

#### Endpoints oficiales vigentes (v2 y v3)
- **Open Food Facts (alimentos, bebidas, suplementos):**
  - `GET https://world.openfoodfacts.org/api/v3/product/{barcode}.json` (v3 recomendada) o `v2` por compatibilidad ([API Reference v3](https://openfoodfacts.github.io/openfoodfacts-server/api/ref-v3/), [API Docs](https://openfoodfacts.github.io/openfoodfacts-server/api/)).
- **Open Beauty Facts (cosméticos, cuidado personal, higiene):**
  - `GET https://world.openbeautyfacts.org/api/v2/product/{barcode}.json` (y rutas v3 equivalentes en la misma infraestructura; [Open Beauty Facts](https://world.openbeautyfacts.org/)).
- **Open Products Facts (productos generales no alimentarios):**
  - `GET https://world.openproductsfacts.org/api/v2/product/{barcode}.json` ([Open Products Facts](https://world.openproductsfacts.org/)).
- **Localización Colombia y campos en español:**
  - Existen portales locales por país (ej. [co.openfoodfacts.org](https://co.openfoodfacts.org/)), aunque la base de datos es compartida globalmente y puede consultarse desde `world.*` pidiendo campos localizados explícitos con el parámetro `?fields=` para reducir payload ([API Tutorial](https://openfoodfacts.github.io/openfoodfacts-server/api/tutorial-off-api/)):
    ```http
    GET https://world.openfoodfacts.org/api/v3/product/7702004003508.json?fields=code,product_name,product_name_es,brands,quantity,categories,image_front_url
    ```

#### Límites de tasa (Rate Limits) y requisito obligatorio de `User-Agent`
- **Lectura por producto (`GET /api/v*/product`):** **15 req/min por dirección IP** ([Open Food Facts API Rate Limits](https://openfoodfacts.github.io/openfoodfacts-server/api/)).
  > **Cambio crítico detectado:** Históricamente Open Food Facts documentaba 100 req/min para lecturas por producto; la documentación vigente fija **15 req/min/IP** para proteger la infraestructura comunitaria.
- **Búsquedas (`GET /api/v*/search` o `/cgi/search.pl`):** **10 req/min por dirección IP**; la documentación prohíbe usarla para *search-as-you-type* ([Open Food Facts API Docs](https://openfoodfacts.github.io/openfoodfacts-server/api/)).
- **Escritura de productos:** Sin límite documentado ([Open Food Facts API Docs](https://openfoodfacts.github.io/openfoodfacts-server/api/)).
- **Header `User-Agent` obligatorio:** Cada petición debe incluir un `User-Agent` descriptivo con formato `AppName/Version (Contacto)` (ej. `SurtoApp/1.0 (contacto@sanmiguel.co)`). Omitirlo o enviar headers genéricos conlleva bloqueos automáticos por firewall ([Open Food Facts API Docs](https://openfoodfacts.github.io/openfoodfacts-server/api/), [Terms of Use](https://world.openfoodfacts.org/terms-of-use)).
- **Regla de uso justo:** Se espera 1 llamada a la API por acción/escaneo real de usuario, caché local obligatoria para evitar consultas repetidas, y uso de volcados masivos (`/data`) en lugar de scraping vía API ([Open Food Facts Data](https://world.openfoodfacts.org/data), [Terms of Use](https://world.openfoodfacts.org/terms-of-use)).

#### Licencia y uso comercial
- **Base de datos:** **Open Database License (ODbL 1.0)**; contenidos individuales bajo **Database Contents License (DbCL)** ([Terms of Use](https://world.openfoodfacts.org/terms-of-use), [Open Food Facts API Docs](https://openfoodfacts.github.io/openfoodfacts-server/api/)).
- **Imágenes de productos:** **Creative Commons Attribution-ShareAlike (CC BY-SA)** ([Terms of Use](https://world.openfoodfacts.org/terms-of-use)).
- **Uso comercial:** **Permitido** gratuitamente sin API key ni pago, cumpliendo:
  1. **Atribución visible** a Open Food/Beauty/Products Facts y su licencia cuando se muestren datos o imágenes en la interfaz.
  2. **Share-Alike** únicamente si se publica o redistribuye una base de datos derivada (mantener los datos en el catálogo privado interno de Alegra no obliga a publicar el inventario comercial de la droguería, pero sí conviene incluir atribución discreta en la tarjeta de sugerencia web).

#### Datos devueltos y cobertura real para Colombia (`770...`)
- **Qué SÍ devuelve:** `product_name`, `product_name_es`, `brands`, `quantity` (ej. `"500 g"`, `"1 L"`), `categories`, `ingredients_text` (INCI en Open Beauty Facts), `image_front_url`, `image_ingredients_url` ([API Reference v3](https://openfoodfacts.github.io/openfoodfacts-server/api/ref-v3/)).
- **Qué NO devuelve:** **No incluye precios en COP** en la API de productos. Existe un proyecto hermano crowdsourced independiente ([Open Prices — `prices.openfoodfacts.org`](https://prices.openfoodfacts.org/) / [repo open-prices](https://github.com/openfoodfacts/open-prices)), pero su enfoque es comunitario (predominantemente supermercados europeos) y no constituye una fuente confiable de precios de droguería/papelería en Colombia.
- **Limitaciones para Droguería y Papelería San Miguel:**
  - **Útil para:** bebidas, snacks, fórmulas nutricionales/suplementos (`Open Food Facts`) y artículos de cuidado personal/aseo/cosmética de marcas globales o masivas (`Open Beauty Facts`).
  - **Cobertura muy baja o nula para:** medicamentos OTC y Rx de laboratorios colombianos/latinoamericanos (no es el propósito de Food/Beauty Facts), insumos médicos y **papelería colombiana** (`770...` de marcas locales como Norma, Scribe, Primavera, Pelikan, etc.), ya que `Open Products Facts` es colaborativo y significativamente más pequeño. *(Nota: No se encontró en la documentación oficial una métrica pública desglosada de cobertura porcentual específica para medicamentos o papelería con prefijo `770` en Colombia; esto debe validarse empíricamente con un muestreo de códigos reales).*

### 1.2 GS1 Colombia — Verified by GS1 (referencia institucional)
- **Qué es:** Registro oficial de GTIN/EAN mantenido por los dueños de marca a través de GS1 Colombia / LOGYCA ([Verified by GS1 Colombia](https://www.gs1co.org/servicios/verified-by-gs1), [Portal Verified by GS1 CO](https://verifiedbygs1co.org/)).
- **Datos que devuelve:** 7 atributos oficiales del fabricante: GTIN, marca, descripción del producto, URL de imagen, clasificación GPC, contenido neto/unidad de medida y mercado objetivo ([GS1 Colombia](https://www.gs1co.org/servicios/verified-by-gs1)). **No incluye precios de venta al público en COP.**
- **Acceso API y precios vigentes (GS1 Colombia):**
  - Los paquetes únicos (250 consultas por `$335,000 COP` hasta 5,000 por `$2,950,000 COP`) son **solo web/Excel y NO incluyen API** ([GS1 Colombia Tarifas](https://www.gs1co.org/servicios/verified-by-gs1)).
  - El acceso por **API** requiere **plan de suscripción** (compromiso trimestral con cupo mensual): desde **1,000 consultas por `$279,000 COP` / ciclo**, 5,000 por `$1,275,000 COP`, 10,000 por `$2,310,000 COP`, hasta 25,000 por `$5,235,000 COP` ([GS1 Colombia](https://www.gs1co.org/servicios/verified-by-gs1)).
- **Veredicto para `surto-app`:** Descartado para MVP/lanzamiento. Es costoso para una droguería/papelería independiente y no resuelve el requisito de **precio de mercado en COP**.

### 1.3 Verificación primaria de UPCitemdb (mencionado en `docs/03-alegra-and-enrichment.md`)
- **Documentación oficial:** [UPCitemdb Getting Started](https://www.upcitemdb.com/wp/docs/main/development/getting-started/) y [Responses / Rate Limits](https://www.upcitemdb.com/wp/docs/main/development/responses/).
- **Endpoint gratuito (Trial/Free sin registro):** `GET https://api.upcitemdb.com/prod/trial/lookup?upc={code}`.
- **Límites reales del tier gratuito:**
  - **Cuota diaria:** **100 peticiones/día por IP** combinadas entre `lookup` y `search` (con `search` limitado a un máximo de **40 req/día**) ([UPCitemdb Docs](https://www.upcitemdb.com/wp/docs/main/development/getting-started/)).
  - **Burst limit (ráfaga):** **6 req/min** para `lookup` (y aún más restrictivo para `search`). Superar el límite responde `HTTP 429` (`TOO_FAST` / `EXCEED_LIMIT`) y seguir enviando peticiones extiende el bloqueo ([UPCitemdb Docs](https://www.upcitemdb.com/wp/docs/main/development/responses/)).
  - **Headers de control:** `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.
- **Cobertura y utilidad para Colombia:** La base es primordialmente retail estadounidense/internacional (UPC-A de 12 dígitos, precios en USD de tiendas de EE.UU.). En un ingreso de pedido de 50–150 productos colombianos (`770...`), el límite de 6 req/min y 100/día se agota de inmediato con baja tasa de acierto y sin precios en COP.

---

## 2. APIs de Búsqueda Web Programática con Soporte Colombia

### 2.1 Serper.dev (Google SERP API)
- **Fuente primaria:** [Serper.dev](https://serper.dev/) (base de endpoints: `https://google.serper.dev`).
- **Endpoints relevantes (todos `POST` con header `X-API-KEY`):**
  - `POST https://google.serper.dev/search` — Búsqueda orgánica de Google (`organic[]`: `title`, `link`, `snippet`, `position`, más atributos/rich snippets si Google los muestra).
  - `POST https://google.serper.dev/shopping` — **Google Shopping** (`shopping[]`: `title`, `source` [nombre de la tienda], `link`, `price` [precio formateado en la moneda del país `gl`], `delivery`, `imageUrl`, `rating`, `ratingCount`, `offers`, `productId`, `position`).
  - `POST https://google.serper.dev/images` — Google Imágenes (`images[]`: `title`, `imageUrl`, `thumbnailUrl`, `source`, `link`, dimensiones).
- **Soporte Colombia:** Soporta explícitamente `gl: "co"` (país Colombia) y `hl: "es"` (idioma español) en el cuerpo JSON ([Serper.dev](https://serper.dev/)).
  ```json
  {
    "q": "7702057072018",
    "gl": "co",
    "hl": "es"
  }
  ```
- **Créditos gratuitos y precios vigentes:**
  - **Free tier:** **2,500 consultas gratis** al registrarse, **sin tarjeta de crédito** ([Serper.dev](https://serper.dev/)).
  - **Modelo de pago:** Paquetes prepago (sin suscripción mensual recurrente); los créditos comprados expiran a los **6 meses**:
    - **Starter:** `$50 USD` por 50,000 créditos (`$1.00 / 1,000` consultas).
    - **Standard:** `$375 USD` por 500,000 créditos (`$0.75 / 1,000`).
    - **Scale:** `$1,250 USD` por 2,500,000 créditos (`$0.50 / 1,000`).
    - **Ultimate:** `$3,750 USD` por 12,500,000 créditos (`$0.30 / 1,000`).
  - **Consumo por consulta:** 1 crédito por consulta exitosa estándar (`/search`, `/shopping`, `/images`). *(Nota de verificación: las consultas fallidas no consumen créditos; si se solicitan profundidades mayores como `num > 10` o paginación en ciertos endpoints, algunos planes/endpoints pueden consumir créditos adicionales — confirmar en el playground/dashboard oficial antes de cambiar el `num` por defecto).*
- **Rate limits:** **50 QPS** en Starter, 100 QPS en Standard, 200 QPS en Scale, 300 QPS en Ultimate.
- **Ventaja decisiva para `surto-app`:** Al consultar el índice real de **Google + Google Shopping Colombia**, suele encontrar directamente fichas de Farmatodo, Cruz Verde, La Rebaja, Locatel, Éxito, MercadoLibre CO y Panamericana devolviendo **título, precio en COP, tienda e `imageUrl` ya estructurados en una sola petición JSON** (`/shopping`), sin tener que raspar páginas protegidas por Cloudflare.

### 2.2 Brave Search API
- **Fuentes primarias:** [Brave Search API](https://brave.com/search/api/) y [Brave Search API Dashboard & Docs](https://api-dashboard.search.brave.com/).
- **Endpoints relevantes (header `X-Subscription-Token`):**
  - `GET https://api.search.brave.com/res/v1/web/search`
  - `GET https://api.search.brave.com/res/v1/images/search` (también News, Videos, LLM Context, Answers).
- **Soporte Colombia:**
  - `country=CO` (código ISO 3166-1 alpha-2; default `US`, o `ALL` para global) y `search_lang=es` ([Brave Web Search Query Docs](https://api-dashboard.search.brave.com/app/documentation/web-search/query)).
- **Metadata estructurada:**
  - `web.results[]` devuelve `title`, `url`, `description`, `meta_url` y `extra_snippets` (si se solicita).
  - `images` devuelve `thumbnail.src` (imagen proxied por `imgs.search.brave.com` ~500px) y `properties.url` (imagen original) ([Brave Image Search Docs](https://api-dashboard.search.brave.com/app/documentation/image-search/query)).
  - **Sin endpoint Shopping dedicado:** Brave no expone un equivalente a Google Shopping. Los precios solo aparecen si el snippet los menciona o si el crawler parseó bloques `schema.org` (`Product`/`Offer`) en resultados enriquecidos.
- **Precios, free tier y rate limits vigentes:**
  - **No existe plan gratuito sin tarjeta:** Brave reemplazó el antiguo free tier por un modelo prepago con **$5 USD de créditos gratis mensuales recurrentes** (no acumulables), pero **exige registrar una tarjeta de crédito** para activar la API key ([Brave Search API](https://brave.com/search/api/)).
  - **Plan Search** (Web, Images, News, Videos, LLM Context): **$5.00 USD por 1,000 requests** (`$0.005 / req`). El crédito mensual de $5 cubre **1,000 peticiones/mes**.
  - **Rate limit:** **50 QPS** en el plan Search.
- **Limitación clave para `surto-app`:** Es **5x más caro** por consulta que Serper Starter (`$5/1k` vs `$1/1k`), requiere tarjeta desde el día 1, carece de Shopping estructurado y depende de su índice propio (históricamente con menor cobertura long-tail que Google para códigos EAN `770...` en catálogos colombianos pequeños; conviene validar si se considerara como fallback).

### 2.3 Tavily API
- **Fuentes primarias:** [Tavily Docs](https://docs.tavily.com/), [Search Endpoint](https://docs.tavily.com/documentation/api-reference/endpoint/search), [Extract Endpoint](https://docs.tavily.com/documentation/api-reference/endpoint/extract), [API Credits](https://docs.tavily.com/documentation/api-credits), [Rate Limits](https://docs.tavily.com/documentation/rate-limits).
- **Endpoints relevantes:**
  - `POST https://api.tavily.com/search` — Búsqueda diseñada para agentes/LLMs.
  - `POST https://api.tavily.com/extract` — Extracción limpia de hasta 20 URLs por llamada (`results[]` + `failed_results[]`).
- **Soporte Colombia y parámetros clave:**
  - `country: "colombia"` (en minúsculas en inglés; **restricción oficial: solo disponible cuando `topic: "general"`**) ([Tavily Search Reference](https://docs.tavily.com/documentation/api-reference/endpoint/search)).
  - `include_images: true` — Devuelve array `images` con URLs de imágenes relevantes (y descripciones opcionales).
  - `include_raw_content: "markdown"` — Devuelve el contenido limpio y parseado de cada página en **Markdown listo para LLM**, además del snippet denso `content` ([Tavily Search Reference](https://docs.tavily.com/documentation/api-reference/endpoint/search)).
  - `include_domains` + `include_domains_mode` (`"restrict"` o `"prefer"`) — Permite priorizar explícitamente droguerías y papelerías colombianas (`farmatodo.com.co`, `cruzverde.com.co`, `larebajavirtual.com`, `exito.com`, `panamericana.com.co`, `mercadolibre.com.co`) sin perder cobertura abierta si se usa `"prefer"`.
  - En `/extract`, el parámetro `format: "markdown"` entrega texto limpio listo para LLM; `extract_depth: "basic"` (1 crédito por cada 5 URLs exitosas) o `"advanced"` (2 créditos por cada 5 URLs exitosas; URLs fallidas no se cobran) ([Tavily API Credits](https://docs.tavily.com/documentation/api-credits)).
- **Precios, free tier y rate limits vigentes:**
  - **Free Tier (Researcher):** **1,000 créditos gratis/mes**, **sin tarjeta de crédito**, reinicio mensual el día 1 ([Tavily API Credits](https://docs.tavily.com/documentation/api-credits)).
  - **Pay-As-You-Go:** **$0.008 / crédito** (`$8.00 / 1,000` créditos). Planes mensuales (Project, Bootstrap, Startup, Growth) desde `$30/mes` bajan el costo efectivo a `$0.0075–$0.005 / crédito`.
  - **Consumo:** Search `basic` = **1 crédito**, Search `advanced` = **2 créditos**; Extract `basic` = 1 crédito / 5 URLs exitosas, `advanced` = 2 créditos / 5 URLs exitosas.
  - **Rate limits:** **100 RPM** en Researcher (Free), **1,000 RPM** en PAYGO/Project/Startup, 1,500 RPM en Growth/Scale (`HTTP 429` + `Retry-After`) ([Tavily Rate Limits](https://docs.tavily.com/documentation/rate-limits)).

### 2.4 Tabla Comparativa para `surto-app` (EAN `770...` en Colombia)

| Criterio | Serper.dev | Brave Search API | Tavily |
| :--- | :--- | :--- | :--- |
| **Índice / Motor** | Google (Web, **Shopping**, Images) | Índice propio de Brave (Web, Images) | Índice/agregación optimizada para IA + extracción |
| **Localización Colombia** | `gl="co"`, `hl="es"` (nativo Google CO) | `country="CO"`, `search_lang="es"` | `country="colombia"` (solo con `topic="general"`) + `include_domains` (`prefer`/`restrict`) |
| **Precios en COP estructurados** | **Excelente** (`/shopping` devuelve `price`, `source`, `imageUrl` limpios) | **Baja** (sin Shopping; solo snippets/microdatos ocasionales) | **Media-Alta** (no tiene Shopping estructurado, pero `content` + `raw_content` en Markdown traen precios de página para parser/LLM) |
| **Fotos de producto** | **Muy buena** (`imageUrl` en `/shopping` + `/images`) | **Buena** (requiere segunda llamada a `/images/search`) | **Buena** (`include_images: true` en el mismo call) |
| **Contenido limpio para LLM** | No (solo snippets; requiere scrape aparte si el snippet no basta) | Parcial (`extra_snippets` / LLM Context) | **Excelente** (`content`, `raw_content: "markdown"` y `/extract`) |
| **Tier gratuito** | **2,500 consultas** iniciales (sin tarjeta, no mensual) | **$5/mes** (= 1,000 req/mes), **requiere tarjeta** | **1,000 créditos/mes** renovables (**sin tarjeta**) |
| **Costo por 1,000 consultas** | **$1.00** (pack $50 / 50k, válido 6 meses) | **$5.00** (prepaid) | **$8.00** PAYGO ($5.00–$7.50 en suscripción) |
| **Rate limit** | **50 QPS** (Starter) | **50 QPS** (Search) | **100 RPM** (Free) / 1,000 RPM (PAYGO) |
| **Encaje para `surto-app`** | **#1 para producción** (mejor relación costo/cobertura/precio COP estructurado) | #3 (más caro por req, requiere tarjeta, sin Shopping) | **#1 para desarrollo/pruebas gratis recurrentes** y **#2 en producción** (si se usa con LLM o `include_domains`) |

---

## 3. Búsqueda Web Self-Hosted (SearXNG) + Extracción Open Source (Firecrawl y Alternativas)

### 3.1 SearXNG (Metabuscador Self-Hosted)
- **Fuentes primarias:** [SearXNG Documentation](https://docs.searxng.org/), [Search API](https://docs.searxng.org/dev/search_api.html), [Search Settings](https://docs.searxng.org/admin/settings/settings_search.html), [Limiter](https://docs.searxng.org/admin/searx.limiter.html), [GitHub `searxng/searxng`](https://github.com/searxng/searxng).
- **Despliegue en Docker Compose:** Corre con la imagen oficial `searxng/searxng:latest` montando `./searxng:/etc/searxng` (y opcionalmente un contenedor `valkey`/`redis` si se habilita el `limiter`). Consumo de RAM bajo (~150–300 MB).
- **Habilitación obligatoria de `format=json`:**
  - Por defecto, `format=json` está **deshabilitado** en `settings.yml` y cualquier llamada `GET /search?q=...&format=json` devuelve **`403 Forbidden`** ([SearXNG Search API](https://docs.searxng.org/dev/search_api.html)).
  - Debe habilitarse explícitamente:
    ```yaml
    search:
      formats:
        - html
        - json
    ```
- **Configuración para Colombia:**
  - Acepta `language=es-CO` y `engines=google,bing,duckduckgo,startpage` vía querystring o `settings.yml` ([SearXNG Search API](https://docs.searxng.org/dev/search_api.html)).
- **Limitaciones reales y riesgos documentados para mostrador en vivo:**
  - **Bloqueos y CAPTCHAs upstream (`suspended_times`):** SearXNG documenta y gestiona explícitamente las suspensiones automáticas cuando los motores upstream bloquean la IP de salida ([SearXNG Search Settings](https://docs.searxng.org/admin/settings/settings_search.html)):
    - `SearxEngineCaptcha`: **86,400 s (24 horas)**
    - `SearxEngineAccessDenied`: **86,400 s (24 horas)**
    - `SearxEngineTooManyRequests`: **3,600 s (1 hora)**
    - `recaptcha_SearxEngineCaptcha` (Google ReCAPTCHA): **604,800 s (7 días)**
    - `cf_SearxEngineCaptcha` (Cloudflare): **1,296,000 s (15 días)**
  - **Impacto en `surto-app`:** Cuando llegan pedidos de 50 a 200 referencias y el operario escanea en serie desde la misma IP residencial/comercial de la droguería, Google suele disparar ReCAPTCHA rápidamente. Una vez disparado, SearXNG suspende Google por 24h–7 días; los motores restantes (DuckDuckGo, Bing, Startpage) tienen menor precisión en EANs colombianos y también pueden limitar tráfico automatizado.
  - **`limiter`:** El limitador interno de SearXNG (con Valkey/Redis) protege la instancia contra abuso de clientes entrantes ([SearXNG Limiter](https://docs.searxng.org/admin/searx.limiter.html)), pero en una instancia local privada de mostrador no evita que una ráfaga legítima de escaneos queme la IP frente a Google.
  - **Latencia y formato:** Al consultar varios motores en paralelo y esperar respuestas/timeouts, la latencia es errática (1.5–6+ s) y no devuelve tarjetas estructuradas de Google Shopping con precios en COP.

### 3.2 Firecrawl (Open Source / Self-Hosted)
- **Fuentes primarias:** [GitHub `firecrawl/firecrawl`](https://github.com/firecrawl/firecrawl), [`SELF_HOST.md`](https://github.com/firecrawl/firecrawl/blob/main/SELF_HOST.md), [Firecrawl Self-Host Docs](https://docs.firecrawl.dev/contributing/self-host).
- **Licencia:** **AGPL-3.0** ([GitHub `firecrawl/firecrawl`](https://github.com/firecrawl/firecrawl)).
- **Servicios requeridos en Docker Compose (self-hosted):**
  1. `api` (Node.js/Express + workers para `/v2/scrape`, `/v2/crawl`, `/v2/map`).
  2. `playwright-service` (microservicio de navegador headless Chromium para renderizar JS).
  3. `redis` (caché, rate limiting y coordinación).
  4. `rabbitmq` (broker de mensajes para jobs en segundo plano).
  5. `nuq-postgres` (PostgreSQL para el sistema de colas `NuQ`; opcionalmente FoundationDB).
  6. *(Opcional, requerido si se quiere `/v2/search` self-hosted)*: contenedor adicional de **SearXNG** conectado vía `SEARXNG_ENDPOINT=http://searxng:8080`, `SEARXNG_ENGINES` y `SEARXNG_CATEGORIES` ([`SELF_HOST.md`](https://github.com/firecrawl/firecrawl/blob/main/SELF_HOST.md)).
- **Consumo de RAM/CPU en máquina local:**
  - Stack considerablemente pesado para añadir al PC local de una droguería: las plantillas de despliegue contemplan hasta **4 vCPU y 8 GB de RAM** para el servicio API/worker (más ~512 MB+ cada uno para Postgres y RabbitMQ, más picos de Chromium en Playwright). Aunque en desarrollo puede arrancar con menos (~2–4 GB efectivos en reposo/baja concurrencia), añade 5–6 contenedores extra a `surto-app`.
  - *(Nota: Firecrawl también ofrece **Firecrawl Local**, un binario Rust ligero de ~11 MB en reposo en `localhost:3002`, pero orientado a uso CLI/local simple sin colas persistentes ni las capacidades completas del servidor; [Firecrawl Docs](https://docs.firecrawl.dev/)).*
- **Extracción estructurada con LLM (BYOK):**
  - **SÍ soportada en self-hosted** para extracción JSON por schema (`/v2/scrape` con formato `json` y `/extract`), pero desactivada por defecto hasta configurar variables de entorno en `.env` ([`SELF_HOST.md`](https://github.com/firecrawl/firecrawl/blob/main/SELF_HOST.md)):
    - **OpenAI o cualquier API compatible con OpenAI (incluyendo gateways o el endpoint OpenAI-compatible de Gemini):** `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `MODEL_NAME`.
    - **Modelos locales con Ollama (marcado como experimental):** `OLLAMA_BASE_URL`, `MODEL_NAME`, `MODEL_EMBEDDING_NAME`.
- **Qué es exclusivo de Firecrawl Cloud (NO incluido en Open Source):**
  - **`fire-engine` (motor propietario):** manejo avanzado anti-bot, rotación de proxies stealth, screenshots y page actions.
  - **Herramientas Cloud-only:** suite Agent, Browser e Interact, además de autenticación/TLS gestionados ([Firecrawl Self-Host Docs](https://docs.firecrawl.dev/contributing/self-host)).
- **Compatibilidad con e-commerce colombianos (Farmatodo, Cruz Verde, Éxito, La Rebaja, Panamericana, MercadoLibre):**
  - La mayoría de grandes cadenas de droguerías y marketplaces en Colombia usan **SPAs con renderizado JS** (VTEX, React/Next.js, Angular) y **WAFs estrictos (Cloudflare, Akamai, protección anti-bot de MercadoLibre)**.
  - Sin `fire-engine` ni proxies residenciales pagos (`PROXY_SERVER`, `PROXY_USERNAME`, `PROXY_PASSWORD`), Firecrawl self-hosted depende únicamente de `fetch` + Playwright estándar, lo que deriva frecuentemente en errores `All scraping engines failed!` o páginas bloqueadas/retos anti-bot ([`firecrawl/firecrawl` Issues / `SELF_HOST.md`](https://github.com/firecrawl/firecrawl/blob/main/SELF_HOST.md)).

### 3.3 Alternativas Open-Source Livianas Comparables

| Alternativa | Licencia / Stack | Contenedores extra en Docker | RAM típica en local | Velocidad por producto | Pros y Contras frente a Firecrawl self-hosted |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Firecrawl Self-Hosted** | AGPL-3.0 (Node + Playwright + Redis + RabbitMQ + Postgres) | 5 (6 con SearXNG) | ~2.5–8 GB | 4–15 s/URL | API madura (`/scrape`, `/extract`, BYOK), pero excesivamente pesado para un PC de mostrador y sin anti-bot (`fire-engine`) en OSS. |
| **Crawl4AI** ([docs.crawl4ai.com](https://docs.crawl4ai.com/), [GitHub](https://github.com/unclecode/crawl4ai)) | **Apache 2.0** (Python + Playwright) | **1** (`unclecode/crawl4ai:basic`, puerto `11235`) | ~500 MB–1.5 GB (escala con concurrencia) | 2–8 s/URL | Mucho más simple que Firecrawl; soporta `LLMExtractionStrategy` (JSON schema/Pydantic) y `JsonCssExtractionStrategy`. Sigue requiriendo Python + Chromium y choca con Cloudflare/WAF sin proxies. |
| **HTTP `fetch` + JSON-LD (`schema.org/Product`) + `cheerio` / `@mozilla/readability` + LLM opcional** | MIT / Apache 2.0 (**nativo en TS/Node dentro de `apps/api`**) | **0** | **< 50 MB** | **0.3–1.2 s/URL** | Cero complejidad en Docker Compose; muchísimas tiendas VTEX/WooCommerce/Shopify exponen `<script type="application/ld+json">` con `name`, `price`, `priceCurrency: "COP"` e `image` en el HTML inicial. Falla en SPAs puros o sitios con Cloudflare estricto (donde ya ganó la API SERP). |

---

## 4. Recomendación Arquitectónica para `surto-app`

### 4.1 Estimación realista de volumen (Droguería y Papelería San Miguel)
- **Catálogo inicial pre-inauguración (dic 2026):** ~1,500 a 4,000 referencias únicas.
- **Operación mensual posterior:** con deduplicación en sesión y **caché SQLite de 7 días** (`product_lookup_cache`), solo se consulta internet cuando entra un SKU nuevo o se verifica precio de un existente cuyo caché expiró: estimado real de **300 a 1,500 consultas/mes**.

### 4.2 Comparativa de Arquitecturas

| Dimensión | Arquitectura A: Caché SQLite + Open*Facts + API SERP (**Serper.dev** o **Tavily**) + Parser/LLM opcional | Arquitectura B: **SearXNG + Firecrawl Self-Hosted** + Ollama/LLM | Arquitectura C (Híbrida pragmática vía `ProductLookupPort`) |
| :--- | :--- | :--- | :--- |
| **Costo mensual estimado** | **$0 USD/mes** durante pruebas y primeros 2,500 SKUs con Serper Free (o 1,000/mes gratis con Tavily). Luego **$50 USD cada 6 meses (~$8.33/mes)** con Serper Starter (50,000 consultas, sobrado). LLM ligero opcional: < $1–2/mes. | **$0 en licencias**, pero exige hardware local potente (8–16 GB RAM libres) y potencialmente proxies pagos ($20–$50/mes) si bloquean la IP. | Mismo costo que A (**$0–$8.33/mes**); agrega fallback opcional gratuito de Tavily (1,000/mes) o extractor liviano JSON-LD en `apps/api`. |
| **Latencia en mostrador** | **0.5–1.5 s** por SKU nuevo (0 ms en caché). | **5–20+ s** por SKU (SearXNG + Playwright + inferencia Ollama/LLM). | **0.5–1.5 s** en camino rápido (Serper `/shopping`), hasta 2–3 s si usa fallback `/search` o LLM ligero. |
| **Estabilidad ante CAPTCHAs / WAFs** | **Muy alta.** Google Shopping/SERP lo gestiona Serper (o Tavily); nunca se bloquea la IP de la droguería. | **Baja / Riesgo crítico.** Ráfagas de escaneo queman Google en SearXNG (suspensión 24h–7d) y Cloudflare bloquea Playwright local. | **Muy alta.** Múltiples proveedores detrás de `ProductLookupPort` sin raspar sitios con WAF. |
| **Complejidad en Docker Compose** | **Mínima** (solo `api` + `web`, 0 servicios nuevos). | **Alta** (+6 contenedores: SearXNG, Valkey, Firecrawl API, Playwright, Redis, RabbitMQ, Postgres). | **Mínima** (0 contenedores nuevos; todo en `apps/api`). |

### 4.3 Arquitectura Recomendada (Decisión Pragmática para Diciembre 2026)

Se recomienda **Arquitectura A / Híbrida Liviana (sin SearXNG ni Firecrawl en Docker Compose)**:

```text
Escaneo EAN/UPC
  │
  ├─ Nivel 0: Caché SQLite local (TTL 7 días) ────────────────────► 0 ms, $0
  │
  ├─ Nivel 1 (Opcional / Asistido, con throttle ≤ 12 req/min):
  │    Open Food Facts / Open Beauty Facts (v3/v2, User-Agent)
  │    └─ Aporta nombre/marca/cantidad/foto en aseo/bebidas, pero NO precio COP.
  │       (Si falta precio COP, igual continúa a Nivel 2).
  │
  └─ Nivel 2 (Motor Principal de Cobertura + Precios COP):
       Adaptador configurable vía ProductLookupPort (SEARCH_PROVIDER):
       ├─ Default recomendado (Producción): Serper.dev
       │    1) POST /shopping { q: barcode, gl: "co", hl: "es" }
       │       → Extrae título, imageUrl, tienda y array de precios COP directamente.
       │    2) Si /shopping devuelve < 2 resultados → fallback a POST /search
       │       { q: `"${barcode}" precio Colombia`, gl: "co", hl: "es" }
       │       → Parser determinista de precios COP en snippets + LLM ligero opcional
       │         (Gemini Flash / GPT-4o-mini) para limpiar título y presentación.
       │
       └─ Segundo adaptador (Dev / Free mensual renovable): Tavily
            POST /search { query: barcode, topic: "general", country: "colombia",
                           include_images: true, include_domains: [...droguerías/papelerías CO],
                           include_domains_mode: "prefer" }
            → 1,000 créditos/mes gratis sin tarjeta; entrega Markdown limpio para parser/LLM.
```

> **¿Cuándo reconsiderar Crawl4AI o extracción HTTP?** Únicamente si en la prueba empírica con códigos reales los snippets de `/search` no muestran el precio de un distribuidor clave cuyo HTML sí expone `schema.org/Product` (JSON-LD) sin Cloudflare. Incluso en ese caso, basta una función nativa `fetch` + `cheerio` en `apps/api` (0 contenedores) antes que montar Firecrawl + SearXNG.

---

## 5. Contraste contra `docs/03-alegra-and-enrichment.md`

Lo diseñado actualmente en [docs/03-alegra-and-enrichment.md](../03-alegra-and-enrichment.md) acierta en lo fundamental (caché SQLite 7 días, `ProductLookupPort` compuesto, localización `gl=co`/`hl=es`, parser determinista + LLM ligero opcional). Sin embargo, esta investigación detecta **5 ajustes concretos** que conviene incorporar antes de `/to-spec`:

1. **Open*Facts ya tiene límite estricto de `15 req/min/IP` en lectura (no 100 req/min) y no da precios COP:**
   - El adaptador de Nivel 1 debe incluir un **rate limiter interno** (ej. máx. 10–12 req/min), enviar siempre un `User-Agent` identificable (`SurtoApp/1.0 (...)`) y mostrar atribución ODbL/CC BY-SA si se usa la foto/metadata.
   - Además, como Open*Facts **nunca devuelve precios en COP** y casi no cubre medicamentos/papelería `770...`, en la práctica Nivel 2 deberá ejecutarse casi siempre para obtener el precio de mercado. Conviene correr Open*Facts en paralelo o solo como enriquecedor secundario de metadata/foto cuando Nivel 2 no devuelva buena imagen.
2. **UPCitemdb debe dejar de ser dependencia por defecto en Nivel 1:**
   - Con **100 req/día** y **6 req/min** en trial + foco en retail estadounidense (USD), genera errores `429` rápidos durante ingresos grandes sin aportar valor en EANs colombianos `770...`. Mantenerlo desactivado por defecto (o solo opcional para códigos UPC-A de 12 dígitos importados).
3. **Diferenciar `/shopping` vs `/search` en Serper.dev:**
   - `docs/03-alegra-and-enrichment.md` plantea queries genéricas al proveedor web. Con **Serper.dev**, usar **`POST /shopping` (`gl=co`, `hl=es`) primero** elimina gran parte del parsing frágil de HTML/snippets porque entrega `price`, `source` e `imageUrl` estructurados; usar `/search` como fallback cuando `/shopping` no devuelva resultados suficientes (frecuente en medicamentos OTC/Rx o papelería escolar local).
4. **Actualizar la nota sobre Brave Search API:**
   - `docs/03-alegra-and-enrichment.md` asume que Serper, Brave y Tavily tienen tier gratuito equivalente. En realidad, **Brave exige tarjeta de crédito obligatoria** (crédito mensual de $5 = 1,000 req/mes), cuesta **$5/1k** (5x Serper) y no tiene Shopping. Priorizar **Serper.dev** (producción) y **Tavily** (desarrollo/free mensual sin tarjeta) en `.env.example`.
5. **Descartar SearXNG + Firecrawl self-hosted para el MVP de diciembre 2026:**
   - No agregar SearXNG ni Firecrawl al `docker-compose.yml`: multiplican la RAM y los contenedores, introducen latencia incompatible con el mostrador y fallan ante Google CAPTCHA y Cloudflare sin proxies pagos.

### Validación empírica recomendada (antes de congelar contratos en `/to-spec`)
Antes de implementar el adaptador definitivo, ejecutar un script puntual de prueba en `scratch/` con **20 códigos reales del inventario** (10 medicamentos/droguería `770...`, 5 cuidado personal/aseo, 5 papelería) contra:
- `Serper.dev /shopping` + `Serper.dev /search` (`gl=co`, `hl=es`) usando los 2,500 créditos gratuitos sin tarjeta.
- `Tavily /search` (`country="colombia"`, `include_images=true`, `include_domains` con `prefer`) usando los 1,000 créditos mensuales gratuitos sin tarjeta.

Medir tasa de acierto de **título**, **precio COP** y **foto válida**, y usar esos datos reales para calibrar el filtro de outliers y el umbral de similitud de metadata.

---

## 6. Índice de Fuentes Primarias Consultadas

- **Open Food Facts / Open Beauty Facts / Open Products Facts:**
  - Documentación API y Rate Limits: https://openfoodfacts.github.io/openfoodfacts-server/api/
  - Referencia API v3: https://openfoodfacts.github.io/openfoodfacts-server/api/ref-v3/
  - Tutorial API y parámetro `fields`: https://openfoodfacts.github.io/openfoodfacts-server/api/tutorial-off-api/
  - Términos de uso y licencias (ODbL / DbCL / CC BY-SA): https://world.openfoodfacts.org/terms-of-use
  - Portal Colombia y descargas: https://co.openfoodfacts.org/ y https://world.openfoodfacts.org/data
  - Proyectos hermanos: https://world.openbeautyfacts.org/, https://world.openproductsfacts.org/, https://prices.openfoodfacts.org/
- **GS1 Colombia (Verified by GS1):**
  - Servicio y tarifas oficiales: https://www.gs1co.org/servicios/verified-by-gs1
  - Portal Verified by GS1 CO: https://verifiedbygs1co.org/
- **UPCitemdb:**
  - Getting Started / Trial limits: https://www.upcitemdb.com/wp/docs/main/development/getting-started/
  - Responses & Burst Rate Limits: https://www.upcitemdb.com/wp/docs/main/development/responses/
- **Serper.dev:**
  - Sitio oficial, precios y créditos: https://serper.dev/
- **Brave Search API:**
  - Planes y precios: https://brave.com/search/api/
  - Documentación Web Search (`country`, `search_lang`): https://api-dashboard.search.brave.com/app/documentation/web-search/query
  - Documentación Image Search: https://api-dashboard.search.brave.com/app/documentation/image-search/query
- **Tavily:**
  - Search Endpoint (`country`, `include_images`, `include_raw_content`, `include_domains`): https://docs.tavily.com/documentation/api-reference/endpoint/search
  - Extract Endpoint: https://docs.tavily.com/documentation/api-reference/endpoint/extract
  - API Credits & Pricing: https://docs.tavily.com/documentation/api-credits
  - Rate Limits: https://docs.tavily.com/documentation/rate-limits
- **SearXNG:**
  - Search API (`format=json`, `language`, `engines`): https://docs.searxng.org/dev/search_api.html
  - Search Settings (`formats`, `suspended_times`): https://docs.searxng.org/admin/settings/settings_search.html
  - Limiter (Valkey/Redis): https://docs.searxng.org/admin/searx.limiter.html
  - Repositorio oficial: https://github.com/searxng/searxng
- **Firecrawl:**
  - Repositorio oficial y licencia AGPL-3.0: https://github.com/firecrawl/firecrawl
  - Guía oficial de Self-Hosting: https://github.com/firecrawl/firecrawl/blob/main/SELF_HOST.md y https://docs.firecrawl.dev/contributing/self-host
- **Crawl4AI:**
  - Documentación oficial: https://docs.crawl4ai.com/
  - Repositorio oficial (Apache 2.0): https://github.com/unclecode/crawl4ai
