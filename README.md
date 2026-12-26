# kaimono-memo

日常の買い物に特化した、スマホ片手操作前提の買い物リスト Web アプリです。
「売場でのドラッグ操作」を排除し、親指タップのみで最小の負担で完結する買い物体験を提供します。

## 📱 プロダクトの目的と特長

- **片手・親指操作に特化**: ドラッグ＆ドロップなどの複雑なジェスチャーは排除し、タップ優先の設計。
- **シンプルな3段階フロー**:
  1. テンプレート（リスト一覧）から選んで、買い物リストへ追加。
  2. 買い物中は、カゴに入れたアイテムをワンタップでチェック。
  3. 最後に「完了」ボタンで、チェック済み項目を一括消去。
- **リスト並び替え**: 買い物ボード全体（カラム）を、ハンドル `☰` を掴んで左右にドラッグして自由に並び替え可能。
- **データのバックアップ**: ツールバーの「エクスポート」で JSON データをダウンロードし、「インポート」でバックアップを復元可能。インポート時は現在のデータを置き換える前に確認する。

## 🛠 構成

- **フロントエンド**: `src/` (Vite + React + TypeScript)
- **バックエンド**: `src/worker/` (Cloudflare Workers + Hono)
- **データベース**: Cloudflare D1 (状態の永続化)
- **ローカル環境**: `docker-compose.yml` によるコンテナ開発

---

## 🚀 ローカル開発

### 1. フロントエンドの起動

```bash
docker compose run --rm app npm ci
docker compose up -d
```

コンテナ内の Vite 開発サーバーがホストの `http://localhost:5173` で起動します。

### 2. バックエンド（Worker）の起動

```bash
bash scripts/start-worker.sh
```

これにより、コンテナ内で `cf dev --mode worker` が立ち上がり、API が `http://localhost:8787` で起動します。

---

### チャットのモデル設定

ローカルではリポジトリ直下の `.env.local` に次の行を設定し、Workerを再起動します。シェルで設定した `AI_MODEL` が優先されます。ツール呼び出しに対応したモデルを選んでください。

```dotenv
AI_MODEL=@cf/qwen/qwen3.8-27b
```

- Cloudflare CLI（cf）では `src/cloudflare.config.ts` がビルド時に `AI_MODEL` を読み込みます。未設定なら上記のモデルを使います。
- Wranglerでは `src/wrangler.prebuilt.jsonc` の `vars.AI_MODEL` を設定します。ViteでMarkdownを取り込むため、先にビルドしてください。

```bash
cd src
npm run build
npx wrangler deploy --dry-run --config wrangler.prebuilt.jsonc
```

## 🗄 データベース（D1）の操作

ローカル D1 は移行前と同じ `src/.wrangler/state` に保存します。Worker を停止してから、必要な SQL を Miniflare で適用します。

```bash
# テーブルを作成
docker compose exec -T app npm run db:local -- d1/schema.sql

# 必要な場合のみ、サンプルデータを上書き
docker compose exec -T app npm run db:local -- d1/seed.sql
```

---

## 🌐 本番へのデプロイ

Cloudflare の GitHub 連携では、ルートを `src/`、ビルドコマンドを `npm run build`、デプロイコマンドを `npm run deploy` に設定します。既存の連携でデプロイ時に `npx wrangler deploy` が実行される場合は、ダッシュボードの Settings → Build で変更してください。

既存の本番連携の両コマンドは、リポジトリのルートから `bash scripts/configure-builds.sh` でも更新できます。事前に `src/` で `npm ci` を実行し、環境変数 `CLOUDFLARE_ACCOUNT_ID` と `CLOUDFLARE_API_TOKEN`（Worker 一覧の読み取りと Builds の編集権限）を設定してください。変更後に失敗したビルドを再実行します。

手動でデプロイする場合は、認証済みの環境で以下を実行します。

```bash
cd src
npm run build
npm run deploy
```

Cloudflare Vite プラグインが Worker と静的ファイルを `.cloudflare/output/` に出力します。
