# 04. Playbook de Arranque: Skills, Prompts y Ventanas de Contexto

> **Meta de negocio:** Tener **Surto + Addon #1 (`order-intake`)** operativo y probado con productos reales de **Droguería y Papelería San Miguel** antes del **12 de diciembre de 2026**.

Este playbook integra el flujo de trabajo de las skills instaladas en `.agents/skills/` (ver `/ask-matt`) con la documentación de este repo (`AGENTS.md`, `CODING_STANDARDS.md` y `docs/01..03`).

---

## 1. ¿Por qué el flujo principal (`/grill-with-docs` → `/to-spec` → `/to-tickets` → `/implement`) y NO `/wayfinder`?

- `/wayfinder` es para proyectos enormes envueltos en niebla donde ni siquiera se sabe qué construir en una sola sesión.
- Aquí el alcance del Addon #1 (`order-intake`), el stack y las reglas de frontend/backend ya están claros y tienes una fecha firme (**12 de diciembre**). El **flujo principal** te lleva a código probado mucho más rápido y genera **tickets verticales (tracer bullets)** — cada ticket corta de extremo a extremo (schema → API → UI → tests) en lugar de construir capas aisladas que no se pueden probar hasta el final.

---

## 2. Mapa Maestro de Pasos y Ventanas de Contexto

Regla de higiene de contexto (según `ask-matt` y `PHASE-BOUNDARIES.md`):
- **Mantén `/grill-with-docs` → `/to-spec` → `/to-tickets` en UNA MISMA ventana de contexto** sin `/clear` ni `/compact`, porque la entrevista es **fuente primaria** y el spec/tickets necesitan el razonamiento literal. (Solo si te acercas a la *smart zone* de ~150k tokens antes de `/to-tickets`, haz `/compact` justo en el límite entre `/to-spec` y `/to-tickets`.)
- **Haz `/clear` (ventana nueva) entre cada `/implement`** y después del setup/research/wizard: el contexto previo es desechable porque toda la verdad ya quedó en el spec, los tickets, `GLOSSARY.md`, ADRs y el código commiteado.

| Orden | Paso / Skill | Objetivo | ¿Ventana nueva antes de este paso? |
| :---: | :--- | :--- | :---: |
| **0** | `git init` + **`/setup-matt-pocock-skills`** | Inicializar Git y configurar tracker de issues (Local `.scratch/` o GitHub), etiquetas de triage y layout de `GLOSSARY.md` / ADRs. | **SÍ (Ventana #1)** |
| **1** | **`/research`** *(opcional, muy recomendado)* | Verificar en background contra **fuentes primarias** los endpoints vigentes de Alegra API v1 y proveedores de búsqueda de códigos de barras en Colombia. | **SÍ (Ventana #2)** |
| **2** | **`/grill-with-docs`** | Entrevista por rondas para cerrar decisiones y casos borde de `surto-app` + `order-intake`; crea `GLOSSARY.md` y ADRs solo si hay decisiones difíciles de revertir. | **SÍ (Ventana #3)** |
| **2b** | **`/prototype`** *(solo si queda una duda de UX/estado)* | Desvío opcional con `/handoff` para probar la pistola de barras/Modo Auto en código desechable. Si todo quedó claro en el paso 2, **se salta**. | Solo si se dispara (vía `/handoff`) |
| **3** | **`/to-spec`** | Sintetizar la conversación + docs en un spec completo con historias de usuario y **seams de testing** acordados. | **NO — Continuar en Ventana #3** |
| **4** | **`/to-tickets`** | Dividir el spec en **tickets verticales (tracer bullets)** con aristas `Blocked by`, cada uno ejecutable en una sola ventana limpia. | **NO — Continuar en Ventana #3** *(o `/compact` solo si te acercas a ~150k tokens)* |
| **5** | **`/wizard`** *(cuando vayas a conectar tu cuenta real)* | Generar un script bash interactivo para configurar `.env` con tus credenciales de Alegra y API key del buscador web. | **SÍ (Ventana #4)** |
| **6A** | **`/implement`** *(Camino A: ticket por ticket)* | Implementar un ticket de la frontera libre usando `/tdd` + commit + `/code-review` (Standards contra `CODING_STANDARDS.md` + Spec). Repetir hasta cerrar todos los tickets. | **SÍ — `/clear` antes de CADA ticket** |
| **6B** | **`/implement-spec`** *(Camino B: paralelo en una corrida)* | Orquestar todo el grafo de tickets con subagentes en paralelo en sus propios worktrees (`/tdd` por ticket) y cerrar con `/code-review` en la rama de integración. | **SÍ (Ventana nueva única)** |
| **7** | **`/retro`** | Revisar cómo fue la sesión (si hubo fricciones o al cerrar un hito) y convertir errores recurrentes en checks automáticos o ajustes en `CODING_STANDARDS.md`. | **NO — Correr en la misma ventana antes de `/clear`** *(o apuntando al log si ya limpiaste)* |

> **Comodín ante bugs difíciles:** Si durante las pruebas con Alegra real o con la pistola física aparece un bug terco o intermitente, abre una ventana nueva y usa **`/diagnosing-bugs`**.

---

## 3. Prompts Detallados Listos para Copiar y Pegar

### PROMPT 0 — Inicializar Git y Configurar Skills (Precondición)
- **Skill:** `/setup-matt-pocock-skills`
- **Ventana de contexto:** Nueva (#1). Al terminar, haz **`/clear`**.
- **Nota previa:** Si aún no has creado el repositorio Git, el propio prompt le pide inicializarlo con el commit inicial de documentación (necesario para `/code-review`, `/implement` e `/implement-spec`).

```text
/setup-matt-pocock-skills

Antes de configurar el tracker, si este directorio aún no es un repositorio git, inicialízalo (`git init`) y haz un commit inicial con la documentación base actual (`AGENTS.md`, `CODING_STANDARDS.md`, `docs/`, `.agents/`).

Para el issue tracker: quiero evaluar si usar archivos locales en `.scratch/` (rápido y 100% local para este proyecto) o GitHub Issues. Guíame paso a paso con el setup del repo.
```

---

### PROMPT 1 — Investigación Técnica contra Fuentes Primarias (Alegra API v1 + Lookup Colombia)
- **Skill:** `/research`
- **Ventana de contexto:** Nueva (#2) tras `/clear`. Al terminar y verificar los `.md` generados, haz **`/clear`**.

```text
/research

Necesito investigar dos frentes técnicos contra fuentes primarias (documentación oficial y APIs vigentes) antes de congelar el diseño de `surto-app` (Droguería y Papelería San Miguel, Colombia):

1. **Alegra API v1 (Colombia):**
   - Autenticación Basic Auth y base URL oficial.
   - Límites de tasa vigentes (rate limits y headers de respuesta).
   - Endpoints exactos y payloads requeridos para: buscar ítems por `reference` o `barcode` (incluyendo límite de paginación), crear un ítem inventariable (`POST /items`), actualizar nombre/descripción/precio (`PUT /items/{id}`), sumar stock mediante ajustes de inventario (`POST /inventory-adjustments`), y consultar bodegas, listas de precios e impuestos (`warehouses`, `price-lists`, `taxes`).
   - Formato actual de los IDs de ítems (string vs numérico / UUID).

2. **Búsqueda de códigos de barras (EAN-13 `770...` / UPC) y precios de mercado en Colombia:**
   - Capacidades reales y límites gratuitos de OpenFoodFacts / OpenBeautyFacts / OpenProductsFacts para productos de droguería/aseo.
   - Mejores APIs de búsqueda web programática con soporte `gl=co` / `hl=es` (Serper.dev, Brave Search API, Tavily) para extraer título, presentación, foto y precio promedio en COP de droguerías y papelerías colombianas.

Guarda los hallazgos citados en `docs/research/alegra-api-v1.md` y `docs/research/barcode-lookup-colombia.md`.
```

---

### PROMPT 2 — Entrevista de Diseño, Glosario y ADRs
- **Skill:** `/grill-with-docs`
- **Ventana de contexto:** **Nueva (#3)** tras `/clear`.
- **IMPORTANTE:** **NO hagas `/clear` al terminar este prompt.** Continúa en esta misma ventana con el Prompt 3 y el Prompt 4.

```text
/grill-with-docs

Lee primero `AGENTS.md`, `CODING_STANDARDS.md`, `docs/01-vision-and-business.md`, `docs/02-architecture.md`, `docs/03-alegra-and-enrichment.md` y cualquier nota en `docs/research/` si existe.

Vamos a diseñar desde cero el MVP de **Surto** (plataforma local de addons para Alegra con Docker Compose) junto con su **Addon #1: Carga Rápida de Pedidos (`order-intake`)** para inaugurar Droguería y Papelería San Miguel el 12 de diciembre de 2026.

Entrevístame por rondas hasta despejar todas las decisiones y casos borde antes de escribir el spec:
- Política exacta del **Modo Auto** cuando un código no existe en Alegra (¿crear borrador en SQLite y crear en Alegra al instante con defaults, o sincronizar en lote? ¿qué pasa con el precio/costo inicial y el IVA entre medicamentos exentos y papelería 19%?).
- Reglas de **consolidación de cantidades** al re-escanear repetidos o editar manualmente mientras hay jobs en vuelo.
- Umbral y UX del **toggle de enriquecimiento web para productos existentes** (divergencia de título/metadata vs sugerencia siempre visible de precio promedio).
- Estrategia exacta de **búsqueda web y extracción de precios en COP** (con o sin LLM opcional) y fallback cuando no haya resultados.
- Estructura del **shell de addons**, persistencia SQLite, SSE y levantamiento local con un solo script (`./start.sh`).

Ve construyendo `GLOSSARY.md` con los términos de dominio que acordemos y propón ADRs en `docs/adr/` solo para decisiones difíciles de revertir.
```

---

### PROMPT 3 — Especificación y Seams de Testing
- **Skill:** `/to-spec`
- **Ventana de contexto:** **MISMA VENTANA (#3)** (continuar directo desde `/grill-with-docs`, sin `/clear` ni `/compact`).

```text
/to-spec

Sintetiza todo lo que acordamos en la entrevista junto con `CODING_STANDARDS.md`, `GLOSSARY.md`, los ADRs y `docs/01..03` en el spec del MVP de Surto + Addon #1 (`order-intake`).

Asegúrate de proponer y confirmar conmigo los **seams de testing** más altos y limpios (respetando `AlegraPort`, `ProductLookupPort`, las rutas Hono y los composables de dominio en Vue 3) antes de publicar el spec en el issue tracker.
```

---

### PROMPT 4 — Desglose en Tickets Verticales (Tracer Bullets)
- **Skill:** `/to-tickets`
- **Ventana de contexto:** **MISMA VENTANA (#3)** (si el contexto se acerca a ~150k tokens al terminar el Prompt 3, corre primero `/compact vamos a dividir el spec recién publicado en tickets verticales con /to-tickets`).
- **Al terminar este prompt:** Haz **`/clear`** antes de empezar a implementar.

```text
/to-tickets

Divide el spec que acabamos de publicar en tickets verticales (**tracer bullets**) con sus dependencias `Blocked by`, donde cada ticket entregue comportamiento verificable de extremo a extremo y quepa cómodo en una sola ventana de contexto limpia.

Ten en cuenta:
- El primer ticket debe dejar andando el esqueleto mínimo verificable (monorepo pnpm, `@surto/shared`, Hono + Vue 3 respetando las 4 capas de `CODING_STANDARDS.md`, Docker Compose + `./start.sh` y un endpoint de salud/addons end-to-end).
- Los siguientes tickets deben cortar verticalmente las capacidades reales de `order-intake` (sesión + escaneo deduplicado + consulta Alegra con fake/real → ajuste manual y sincronización de inventario → Modo Auto no bloqueante + SSE → enriquecimiento web + precio promedio + detector de divergencia → revisión final de sesión y puesta a punto con Alegra real).
- Muéstrame el grafo de tickets para aprobar granularidad y dependencias antes de publicarlos en el tracker.
```

---

### PROMPT 5 — Wizard Interactivo de Credenciales Locales (`.env`)
- **Skill:** `/wizard`
- **Ventana de contexto:** Nueva (#4) tras `/clear`. (Puedes correrlo antes del primer ticket que toque Alegra real o al final antes de pruebas reales.) Al terminar, haz **`/clear`**.

```text
/wizard

Crea un script interactivo reutilizable en `scripts/setup-env.sh` que me guíe paso a paso para configurar `.env` en local para Surto:
1. Obtener `ALEGRA_EMAIL` y `ALEGRA_API_TOKEN` desde mi cuenta de Alegra (abriendo la URL correspondiente y pidiendo el token con entrada oculta).
2. Configurar las variables opcionales del proveedor de búsqueda web (`SEARCH_PROVIDER`, `SEARCH_API_KEY`) y del LLM opcional (`LLM_PROVIDER`, `LLM_API_KEY`) si decido activarlos.
3. Dejar listas las variables locales (`API_PORT`, `WEB_PORT`, `DATABASE_PATH`).

Verifícalo estáticamente (`bash -n`) y dime cómo ejecutarlo.
```

---

### PROMPT 6 — Implementación (Elige Camino A o Camino B)

#### Camino A (Recomendado si quieres probar y controlar cada incremento): `/implement` ticket por ticket
- **Skill:** `/implement` (ejecuta internamente `/tdd` + commit + `/code-review` en 2 ejes: **Standards** contra `CODING_STANDARDS.md` + **Spec**).
- **Ventana de contexto:** **NUEVA (`/clear`) ANTES DE CADA TICKET.**

```text
/implement <número-o-ruta-del-siguiente-ticket-en-la-frontera>

Lee `AGENTS.md`, `CODING_STANDARDS.md` y `GLOSSARY.md` antes de empezar.
Implementa este ticket siguiendo TDD en los seams acordados en el spec, respeta estrictamente las 4 capas de Vue 3 (sin prop drilling, componentes dumb, TanStack Query con factory keys) y la arquitectura de Hono (Vertical Slices + Ports & Adapters + `@surto/shared`), y cierra con `/code-review`.
```

#### Camino B (Máxima velocidad en paralelo): `/implement-spec`
- **Skill:** `/implement-spec` (lee todo el grafo de tickets, corre subagentes implementadores en paralelo sobre la frontera libre en worktrees aislados con `/tdd`, los integra en una rama y ejecuta `/code-review` al final).
- **Ventana de contexto:** **Nueva** tras `/clear`.

```text
/implement-spec <referencia-o-ruta-del-spec>

Ejecuta el grafo completo de tickets del spec en una rama de integración, asegurando que todos los subagentes implementadores respeten `CODING_STANDARDS.md` y `GLOSSARY.md`, y corre `/code-review` completo antes de entregar la rama lista.
```

---

### PROMPT 7 — Retrospectiva para Endurecer el Entorno (Opcional tras un hito o si un ticket dio problemas)
- **Skill:** `/retro`
- **Ventana de contexto:** **MISMA ventana** de la sesión que quieres analizar (antes de `/clear`), o en una nueva apuntando al log de esa sesión.

```text
/retro

Revisa esta sesión y propón mejoras concretas al entorno del repo (checks deterministas de lint/typecheck/arquitectura para proteger las 4 capas de Vue 3 y `@surto/shared`, ajustes a `CODING_STANDARDS.md` o punteros en `AGENTS.md`) para que los siguientes tickets salgan más limpios y rápidos.
```
