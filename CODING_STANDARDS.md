# CODING_STANDARDS.md — Surto

Estándares de arquitectura y código que toda implementación debe cumplir y que `/code-review` (eje **Standards**) audita en cada cambio.

---

## 1. Monorepo y Contratos Compartidos (`packages/shared`)

- **Única fuente de verdad (`@surto/shared`):** Define todos los DTOs, contratos HTTP, eventos SSE, enums de dominio y constantes compartidas como esquemas **Zod** en `packages/shared`, inferiendo los tipos TypeScript con `z.infer<>`.
- **Consumo uniforme:** Tanto `apps/api` (validación en rutas con `@hono/zod-validator`) como `apps/web` (tipado en clientes HTTP y TanStack Query) importan esquemas y tipos exclusivamente desde `@surto/shared`; evita redeclarar interfaces equivalentes en front o back.
- **Seguridad local:** Las credenciales de Alegra (`ALEGRA_EMAIL`, `ALEGRA_API_TOKEN`) y claves de búsqueda web residen únicamente en variables de entorno del backend (`apps/api`). El frontend nunca recibe ni almacena secretos.

---

## 2. Frontend (`apps/web` — Vue 3 + Vite + TanStack Vue Query)

### Flujo de Datos en 4 Capas Estrictas
Respeta siempre la dirección unidireccional de dependencias (Capa 4 → Capa 3 → Capa 2 → Capa 1):

1. **Capa 1 — API / Servicios (`src/api/`):**
   - Instancia Axios y funciones puras `async` tipadas con `@surto/shared`.
   - Sin estado de Vue (`ref`, `computed`), sin TanStack Query y sin efectos de UI.
2. **Capa 2 — Queries y Mutaciones (`src/queries/`):**
   - Wrappers de TanStack Vue Query (`useQuery`, `useMutation`) respaldados por **Query Key Factories** tipadas por dominio (ej. `orderIntakeKeys.session(id)`).
   - Gestiona invalidación de caché y actualizaciones optimistas aquí, no en componentes.
3. **Capa 3 — Composables de Dominio (`src/features/<addon>/composables/`):**
   - Contienen toda la lógica de negocio del slice, orquestación de sesión, cola optimista de escaneo, suscripción SSE e importación de la Capa 2.
   - Efectos de navegador/hardware (ej. `useBarcodeScannerListener`, audio beep, conexión SSE) viven en composables pequeños con limpieza automática (`onScopeDispose` / `watchEffect`).
4. **Capa 4 — Vistas (`src/features/<addon>/views/`):**
   - Instancian los composables de dominio (Capa 3) y exponen el estado y acciones al subárbol usando **`provide` tipado con `InjectionKey`** (vía helpers `provide<Feature>Context` / `use<Feature>Context` en `features/<addon>/context/`).
   - Componen templates y organisms de forma declarativa, sin lógica de negocio inline.

### Atomic Design y Dumb Components
- Ubica componentes UI en `src/components/{atoms,molecules,organisms,templates}` (compartidos) o `src/features/<addon>/components/` (específicos del addon).
- **Componentes dumb:** Mantén mínimo JavaScript y limita su estado interno a estado puramente visual/local (hover, focus, tab activo, drawer abierto/cerrado).
- **Aislamiento de red y dominio:** Los componentes dumb (`atoms`, `molecules`, `organisms`, `templates`) nunca importan `src/api/`, Axios ni TanStack Vue Query directamente.

### Cero Prop Drilling y Cero `onMounted` Cargados
- **Provide / Inject por defecto en features:** Los `atoms` y `molecules` genéricos aceptan props visuales mínimas para mantenerse reutilizables; los `organisms` y bloques de una feature consumen estado y acciones mediante `use<Feature>Context()` (`inject`) en lugar de cadenas de props desde la vista.
- **Carga declarativa:** Obtén datos de servidor con `useQuery` (Capa 2) y encapsula suscripciones en composables dedicados. Evita bloques largos de inicialización o fetch imperativo dentro de `onMounted`.

---

## 3. Backend (`apps/api` — Hono + TypeScript + SQLite)

### Modularidad y Seams Limpios
- **Vertical Slices por addon (`src/modules/<module>/`):** Cada addon agrupa sus rutas Hono, casos de uso y persistencia específica dentro de su carpeta y se monta en `app.ts` bajo `/api/addons/<addon-id>/*`.
- **Ports & Adapters en `src/core/`:** Aísla integraciones externas volátiles (`AlegraPort`, `ProductLookupPort`) detrás de interfaces pequeñas (módulos profundos con seams claros) para poder intercambiar adaptadores reales y fakes deterministas en tests.
- **Inyección de dependencias:** Pasa adaptadores y repositorios como dependencias a los casos de uso/módulos en lugar de instanciar clientes HTTP concretos dentro de la lógica de negocio.

### Operación No Bloqueante y Confiabilidad
- **Escaneo instantáneo:** El endpoint de escaneo persiste el evento/incremento en SQLite local y responde de inmediato sin esperar llamadas de red a Alegra ni a internet.
- **Deduplicación en sesión:** Re-escanear una referencia ya presente en la sesión o editar su cantidad manualmente actualiza SQLite y la cola de deltas sin volver a consultar `GET /items` en Alegra.
- **Consolidación frente a concurrencia:** En Modo Auto, el worker lee la cantidad consolidada más reciente en SQLite (`scannedQuantity` vs `syncedQuantity`) para evitar carreras cuando el mismo código se escanea varias veces seguidas.
- **Respeto a límites de Alegra:** El adaptador de Alegra centraliza Basic Auth, concurrencia acotada, lectura de headers de rate limit y reintento ante `429`/`5xx`.
- **IDs de Alegra:** Tipa siempre los identificadores de ítems de Alegra como `string`.

---

## 4. Testing y DevOps

- **Tests en seams públicos:** Prueba comportamiento observable a través de interfaces públicas (rutas Hono, casos de uso con fakes en los ports `AlegraPort` / `ProductLookupPort`, composables de dominio). Evita tests acoplados a detalles privados o aserciones tautológicas.
- **Arranque en un comando:** Mantén `docker-compose.yml`, `.env.example` y `./start.sh` sincronizados con cualquier nueva variable de entorno o servicio, persistiendo la base SQLite en `./data/` (excluida de git).
