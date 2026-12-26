#!/usr/bin/env bash

set -eu

cd "$(dirname "$0")/.."
docker compose exec app npx cf dev --mode worker -- --host 0.0.0.0 --port 8787 --strictPort
