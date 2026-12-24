#!/bin/sh
# Arranque del contenedor: migraciones -> (seeds de demostración, solo si se piden) -> API.
set -eu

echo "Aplicando migraciones..."
node dist/database/run-migrations.js

if [ "${SEED_DEMO_DATA:-false}" = "true" ]; then
  echo "Sembrando datos de demostración..."
  node dist/database/seeds/run-seed.js
fi

exec node dist/main.js
