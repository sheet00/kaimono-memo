#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../src"
: "${CLOUDFLARE_ACCOUNT_ID:?Cloudflare のアカウント ID を指定してください}"
: "${CLOUDFLARE_API_TOKEN:?Workers の読み取りと Builds の編集が可能なトークンを指定してください}"

# Builds API は Worker 名ではなく script tag を要求する。
tag=$(node --input-type=module <<'JS'
import config from './cloudflare.config.ts'

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env
const response = await fetch(
  `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/workers/scripts`,
  { headers: { Authorization: `Bearer ${token}` } },
)
if (!response.ok) throw new Error(`Worker 一覧の取得に失敗しました (HTTP ${response.status})`)
const { result } = await response.json()
const worker = result.find(({ id }) => id === config.worker.name)
if (!worker?.tag) throw new Error(`${config.worker.name} の script tag を取得できませんでした`)
console.log(worker.tag)
JS
)

exec ./node_modules/.bin/cf builds workers edit "$tag" \
  --production-settings-build-command 'npm run build' \
  --production-settings-deploy-command 'npm run deploy'
