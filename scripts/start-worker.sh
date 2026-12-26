#!/usr/bin/env bash

set -eu

cd "$(dirname "$0")/.."
if [ "${1:-}" = "--set-token" ]; then
  umask 077
  read -rsp 'Cloudflare API Token: ' token
  echo
  [[ "$token" =~ ^[A-Za-z0-9_.-]+$ ]] || exit 1
  tmp=$(mktemp .env.local.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  if [ -f .env.local ]; then
    sed '/^CLOUDFLARE_API_TOKEN=/d' .env.local > "$tmp"
  fi
  printf 'CLOUDFLARE_API_TOKEN=%s\n' "$token" >> "$tmp"
  mv "$tmp" .env.local
  export CLOUDFLARE_API_TOKEN="$token"
fi

if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] && [ -f .env.local ]; then
  CLOUDFLARE_API_TOKEN=$(sed -n 's/^CLOUDFLARE_API_TOKEN=//p' .env.local | tail -n 1)
  export CLOUDFLARE_API_TOKEN
fi

if [ -n "${CLOUDFLARE_API_TOKEN:-}" ]; then
  # Keep the AI credential outside Vite's root and out of command arguments.
  export LOCAL_AI_TOKEN="$CLOUDFLARE_API_TOKEN"
  export LOCAL_AI_ACCOUNT="${CLOUDFLARE_ACCOUNT_ID:-d593ec56480c8f86d76fc27367ed24ca}"
else
  echo 'ローカルモードで起動します。AIを使うには .env.local に CLOUDFLARE_API_TOKEN を設定してください。'
  unset LOCAL_AI_TOKEN LOCAL_AI_ACCOUNT
fi

if [ -z "${AI_MODEL:-}" ] && [ -f .env.local ]; then
  AI_MODEL=$(sed -n 's/^AI_MODEL=//p' .env.local | tail -n 1)
  export AI_MODEL
fi

docker compose exec -e AI_MODEL -e LOCAL_AI_TOKEN -e LOCAL_AI_ACCOUNT app \
  npx cf dev --mode worker -- --host 0.0.0.0 --port 8787 --strictPort
