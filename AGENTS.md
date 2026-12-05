# AGENTS.md — Surto (Alegra Addons & Utilities Suite)

Suite local de addons y utilidades para la cuenta de **Alegra** de **Droguería y Papelería San Miguel** (Colombia, `COP`, inauguración: **12 de diciembre de 2026**). Ejecución 100% local vía Docker Compose, sin autenticación de usuarios; las credenciales de Alegra viven únicamente en `.env` del backend.

## Context Pointers

Lee el documento correspondiente antes de diseñar, especificar, implementar o revisar:

- **Estándares de código y arquitectura (obligatorio antes de escribir o revisar código):** [CODING_STANDARDS.md](CODING_STANDARDS.md) — reglas estrictas de las 4 capas Vue 3, Atomic Design, `provide`/`inject`, Hono Vertical Slices + Ports & Adapters, Zod en `@surto/shared` y testing en seams.
- **Visión, negocio y requisitos del Addon #1 (`order-intake`):** [docs/01-vision-and-business.md](docs/01-vision-and-business.md) — flujo de escaneo, deduplicación, Modo Asistido vs Modo Auto, toggle web para existentes y criterios de lanzamiento.
- **Arquitectura del monorepo y diagramas de capas:** [docs/02-architecture.md](docs/02-architecture.md) — estructura `pnpm` workspaces (`packages/shared`, `apps/api`, `apps/web`), SQLite local, SSE y Docker Compose.
- **Integración con Alegra API v1 y enriquecimiento web:** [docs/03-alegra-and-enrichment.md](docs/03-alegra-and-enrichment.md) — detalles técnicos de Alegra, escaneo no bloqueante, pipeline en cascada para Colombia y detector de divergencias.
- **Playbook de prompts, skills y ventanas de contexto:** [docs/04-roadmap-and-prompts.md](docs/04-roadmap-and-prompts.md) — flujo paso a paso usando las skills instaladas (`/setup-matt-pocock-skills`, `/research`, `/grill-with-docs`, `/to-spec`, `/to-tickets`, `/wizard`, `/implement` / `/implement-spec`, `/retro`).

## Reglas Operativas Rápidas

- **Stack:** Monorepo `pnpm` (`packages/shared` Zod + `apps/api` Hono/SQLite + `apps/web` Vue 3/Vite/TanStack Vue Query) levantado con `./start.sh` / `docker compose up --build`.
- **Prioridad:** Pragmatismo, velocidad operativa en mostrador y confiabilidad antes del **12 de diciembre de 2026**.
- **Flujo de trabajo:** Sigue las skills instaladas en `.agents/skills/` (ver `/ask-matt` para elegir skill o límite de fase). Ejecuta `/setup-matt-pocock-skills` antes del primer `/to-spec` o `/to-tickets`.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`GaboDotCodes/surto-app`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
