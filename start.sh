#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ ! -f ".env" ]]; then
  cp ".env.example" ".env"
  echo "[surto] Se creó .env a partir de .env.example."
  echo "[surto] Recuerda completar ALEGRA_EMAIL y ALEGRA_API_TOKEN (o ejecuta ./scripts/setup-env.sh)."
fi

mkdir -p "$ROOT_DIR/data"

WEB_PORT="5173"
if [[ -f ".env" ]]; then
  RAW_PORT="$(grep -E '^WEB_PORT=' .env | tail -n1 | cut -d'=' -f2- || true)"
  RAW_PORT="${RAW_PORT%\"}"
  RAW_PORT="${RAW_PORT#\"}"
  RAW_PORT="${RAW_PORT%\'}"
  RAW_PORT="${RAW_PORT#\'}"
  if [[ -n "$RAW_PORT" ]]; then
    WEB_PORT="$RAW_PORT"
  fi
fi

if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD=(docker compose)
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD=(docker-compose)
else
  echo "[surto] Error: Docker Compose no está disponible en este equipo." >&2
  exit 1
fi

echo "[surto] Levantando Surto (api + web) con Docker Compose..."
"${COMPOSE_CMD[@]}" up --build -d "$@"

echo ""
echo "[surto] Surto está listo en: http://localhost:${WEB_PORT}"
echo "[surto] Para ver logs en vivo: ${COMPOSE_CMD[*]} logs -f"
echo "[surto] Para detener los servicios: ${COMPOSE_CMD[*]} down"
