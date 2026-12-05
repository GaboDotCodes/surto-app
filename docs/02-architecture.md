# 02. Arquitectura Técnica Recomendada

Este documento responde a la pregunta: **"¿Qué arquitectura usar para Hono + estructuras compartidas entre back y front + Vue 3 con reglas estrictas + Docker Compose?"**

---

## 1. Arquitectura General: Monorepo Pragmático (`pnpm workspaces`)

La forma más limpia, rápida y libre de desincronizaciones para compartir estructuras de datos entre Hono y Vue 3 es un **monorepo con `pnpm` workspaces** y un paquete compartido `@surto/shared` basado en **Zod** (validación en runtime + inferencia automática de tipos TypeScript en compile-time).

```text
surto-app/
├── AGENTS.md
├── docs/
│   ├── 01-vision-and-business.md
│   ├── 02-architecture.md
│   ├── 03-alegra-and-enrichment.md
│   └── 04-roadmap-and-prompts.md
├── docker-compose.yml
├── start.sh                       # Script único para levantar todo en local
├── .env.example
├── package.json                   # Scripts raíz (dev, build, typecheck, test)
├── pnpm-workspace.yaml
├── packages/
│   └── shared/                    # @surto/shared — ÚNICA FUENTE DE VERDAD
│       └── src/
│           ├── index.ts
│           ├── addons/            # Metadatos y registro compartido de addons
│           ├── alegra/            # Schemas Zod de Alegra (Item, InventoryAdjustment, etc.)
│           ├── order-intake/      # Schemas Zod del Addon #1 (Session, ScanItem, Suggestions, Jobs)
│           └── common/            # ApiResponse, Pagination, ErrorCodes
├── apps/
│   ├── api/                       # @surto/api — Backend Hono (Node 22 + tsx / Bun)
│   │   ├── Dockerfile
│   │   └── src/
│   │       ├── index.ts           # Entrypoint HTTP server
│   │       ├── app.ts             # Composición de Hono app + exportación de AppType (Hono RPC)
│   │       ├── config/            # Validación de .env con Zod
│   │       ├── db/                # SQLite (better-sqlite3 + Drizzle ORM) + migraciones
│   │       ├── core/              # Infraestructura compartida entre addons
│   │       │   ├── alegra/        # Port + Adapter Alegra API v1 + RateLimiter
│   │       │   ├── lookup/        # Port + Pipeline de búsqueda de códigos de barras en internet
│   │       │   ├── queue/         # Cola asíncrona en memoria respaldada por SQLite (worker)
│   │       │   ├── events/        # EventBus / SSE stream para progreso en vivo al frontend
│   │       │   └── http/          # Error handler, middleware de logging, CORS
│   │       └── modules/           # VERTICAL SLICES (un módulo por addon)
│   │           ├── health/
│   │           ├── catalog/       # Búsqueda/caché local de catálogo Alegra
│   │           └── order-intake/  # Addon #1: routes, service/use-cases, repository
│   └── web/                       # @surto/web — Frontend Vue 3 + Vite
│       ├── Dockerfile
│       └── src/
│           ├── main.ts
│           ├── App.vue
│           ├── router/            # Rutas + registro dinámico de addons
│           ├── api/               # CAPA 1: Clientes HTTP (Axios / Hono hc) sin estado Vue
│           ├── queries/           # CAPA 2: TanStack Vue Query + Query Key Factories
│           ├── components/        # Atomic Design (SOLO dumb components)
│           │   ├── atoms/
│           │   ├── molecules/
│           │   ├── organisms/
│           │   └── templates/
│           ├── composables/       # Composables transversales (ej. scanner keyboard, audio beep)
│           └── features/          # Vertical slices de frontend (un directorio por addon)
│               └── order-intake/
│                   ├── context/       # InjectionKeys + helpers provide/inject tipados
│                   ├── composables/   # CAPA 3: Lógica de dominio que importa Capa 2
│                   ├── components/    # Organismos/moléculas específicas del addon (dumb)
│                   └── views/         # CAPA 4: Vistas que arman composables y hacen provide()
└── data/                          # Volumen montado para SQLite local (ignorado en git)
```

---

## 2. Arquitectura Recomendada para el Backend (Hono)

### Patrón elegido: **Vertical Slices (Modular) + Ports & Adapters (Hexagonal Ligero) + SQLite Local**

**¿Por qué esta arquitectura y NO una Clean Architecture pesada ni un MVC plano?**
1. **Vertical Slices (`src/modules/<addon>/`)** encaja 1-a-1 con tu visión de **sistema de addons**. Agregar un segundo addon mañana significa crear una nueva carpeta en `apps/api/src/modules/<nuevo-addon>/` y montarla en `app.ts` sin tocar los addons existentes.
2. **Ports & Adapters en `src/core/`** aísla exactamente las dos partes volátiles del sistema:
   - **`AlegraPort` → `AlegraHttpAdapter`:** Maneja autenticación Basic Auth, reintentos ante 429 (`X-Rate-Limit-Reset`), paginación y mapeo entre Alegra y nuestro dominio. En tests usas `FakeAlegraAdapter`.
   - **`ProductLookupPort` → `CompositeLookupAdapter`:** Permite encadenar proveedores (ej. 1. Caché local SQLite → 2. Base de códigos de barras → 3. Búsqueda web Colombia + extracción estructurada de título/presentación/precio promedio/foto) sin acoplar el addon a un solo proveedor.
3. **SQLite local (`better-sqlite3` + Drizzle ORM):**
   - Cero contenedores extra de base de datos, un solo archivo en `./data/surto.db`.
   - **Resuelve 4 problemas críticos de golpe:**
     1. **Persistencia de sesiones de escaneo:** Si refrescas el navegador o se va la luz en medio de un pedido de 100 productos, no pierdes nada.
     2. **Cola durable para Modo Auto:** Cada escaneo se guarda en SQLite al instante (< 2 ms) y el worker en segundo plano procesa las llamadas a Alegra e internet sin bloquear al usuario.
     3. **Caché de lookups de internet:** Si un código de barras ya fue buscado antes, no vuelves a gastar tiempo ni cuota de API.
     4. **Caché de referencias de Alegra:** Acelera búsquedas repetidas y reduce consumo del rate limit de Alegra.
4. **Estructuras compartidas (Zod + Hono RPC opcional):**
   - Todos los payloads de request/response se definen **una sola vez** en `packages/shared` con Zod.
   - En Hono se validan con `@hono/zod-validator`.
   - Opcionalmente, Hono exporta `export type AppType = typeof routes`, permitiendo tipado end-to-end si se usa `hono/client`, o tipado estricto con Axios importando directamente los tipos de `@surto/shared` (ambos mantienen 100% paridad entre back y front).
5. **Streaming de actualizaciones (SSE — Server-Sent Events):**
   - En lugar de hacer polling agresivo cada segundo mientras corre el Modo Auto, Hono soporta `streamSSE` nativamente. Cuando el worker termina de consultar Alegra o internet para un código, emite un evento SSE y el frontend actualiza/invalida el cache de TanStack Query al instante.

---

## 3. Arquitectura Estricta del Frontend (Vue 3)

Se respetan al 100% las 4 capas separadas + Atomic Design + Provide/Inject:

```text
┌──────────────────────────────────────────────────────────────────────┐
│ CAPA 4: VIEWS (features/<addon>/views/*.vue)                         │
│ - Importan composables de dominio (Capa 3)                           │
│ - Llaman provide*() para exponer estado y acciones al subárbol       │
│ - Componen Templates/Organisms sin prop drilling                     │
│ - Cero onMounted pesados                                             │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ provide / inject (InjectionKey tipado)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│ UI COMPONENTS (components/atoms|molecules|organisms|templates)       │
│ - Dumb components (estado puramente visual: focus, drawer, tabs)     │
│ - Consumen datos/acciones vía use*Context() (inject) o props locales │
│   mínimas en atoms/molecules reutilizables                           │
│ - Mínimo JS, cero lógica de negocio, cero fetch                      │
└──────────────────────────────────────────────────────────────────────┘
                                ▲
┌───────────────────────────────┴──────────────────────────────────────┐
│ CAPA 3: DOMAIN COMPOSABLES (features/<addon>/composables/*.ts)       │
│ - Toda la lógica de negocio y orquestación por slice/dominio         │
│ - Ej: useOrderIntakeSession, useScanQueue, useProductReview          │
│ - Importan queries y mutaciones de la Capa 2                         │
│ - Suscripción SSE -> actualiza cache de TanStack Query               │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ importa
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│ CAPA 2: TANSTACK VUE QUERY (queries/*.ts)                            │
│ - Query Key Factories centralizadas (ej. orderIntakeKeys)            │
│ - useQuery / useMutation tipados con @surto/shared                   │
│ - Invalidación y optimistic updates controlados                      │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ importa
                                ▼
┌───────────────────────────────┴──────────────────────────────────────┐
│ CAPA 1: API & CLIENTS (api/*.ts)                                     │
│ - Instancia Axios configurada (baseURL, interceptors, errores)       │
│ - Funciones puras async tipadas con DTOs de @surto/shared            │
│ - Cero dependencias de Vue o TanStack                                │
└──────────────────────────────────────────────────────────────────────┘
```

### Reglas concretas para evitar anti-patrones en Vue 3
- **Factory Keys de TanStack Query:**
  ```ts
  export const orderIntakeKeys = {
    all: ['order-intake'] as const,
    sessions: () => [...orderIntakeKeys.all, 'sessions'] as const,
    session: (id: string) => [...orderIntakeKeys.sessions(), id] as const,
    items: (sessionId: string) => [...orderIntakeKeys.session(sessionId), 'items'] as const,
  }
  ```
- **Provide / Inject tipado (sin Prop Drilling):**
  - Las `atoms` genéricas (ej. `BaseButton`, `BaseBadge`, `BaseInput`) reciben sus props visuales directas (son átomos puros reutilizables).
  - Los `organisms` y bloques de una feature (ej. `ScannerBar`, `ScannedItemsTable`, `ItemReviewDrawer`, `SessionSummaryHeader`) **NO reciben cadenas de props** desde la vista: inyectan el contexto provisto por la vista mediante `useOrderIntakeContext()`.
- **Evitar `onMounted` cargados:**
  - Los datos se obtienen declarativamente con `useQuery`.
  - Los efectos del DOM (como escuchar el lector de códigos de barras o la conexión SSE) viven en composables dedicados y reutilizables con cleanup automático (`onScopeDispose` / `watchEffect`).

---

## 4. Extensibilidad: Registro Ligero de Addons
Para que añadir un nuevo addon sea trivial sin sobre-ingeniería:
- En `packages/shared/src/addons/registry.ts`: lista tipada de addons (`id`, `name`, `description`, `route`, `icon`, `status`).
- En `apps/api/src/app.ts`: cada addon expone un router Hono montado bajo `/api/addons/<addon-id>/*`.
- En `apps/web/src/router/`: cada addon registra su ruta bajo `/addons/<addon-id>` y aparece automáticamente en el sidebar/home del shell.

---

## 5. DevOps Local (Docker Compose + 1 Script)
- `docker-compose.yml` con dos servicios:
  - `api`: Hono en puerto `3001`, volumen `./data:/app/data` (SQLite persistente), lee `.env`.
  - `web`: Vite dev server (en desarrollo) o Nginx estático con proxy `/api` → `api:3001` (en modo local estable) en puerto `5173` / `8080`.
- Script `./start.sh` en la raíz:
  1. Verifica que exista `.env` (si no existe, copia `.env.example` y avisa qué variables de Alegra llenar).
  2. Crea `./data` si no existe.
  3. Ejecuta `docker compose up --build -d` (o modo foreground con logs) y muestra la URL lista para abrir en el navegador (`http://localhost:5173`).
