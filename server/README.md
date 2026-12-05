# BullShitJobs 会社用サーバー

BullShitTimecards（出退勤・有給・申請）と BullShitProjects（案件）のデータを社員みんなで共有するサーバーです。
Cloudflare Workers + D1（データベース）で動きます。

## 公開のしかた

1. Cloudflare で API トークンを作る（テンプレート「Edit Cloudflare Workers」）
2. GitHub のリポジトリの Settings → Secrets and variables → Actions に `CLOUDFLARE_API_TOKEN` として登録
3. Actions の「Deploy company server (Cloudflare)」を実行（`server/` を変えて push しても自動で公開されます）

公開されたURL（`https://bullshitjobs-biz.<アカウント>.workers.dev`）をアプリの「勤怠」画面に入れます。
**最初に接続した人が管理者になります**。公開したらすぐに管理者として接続してください。

## しくみ

- 端末ごとの合言葉（トークン）で認証。サーバーには SHA-256 だけ保存
- 社員は管理者が発行する招待コード（7日間・1回限り）で端末を登録
- 打刻はサーバーの時刻で記録。修正や承認は `audit` テーブルに残る
- 計算ロジック（有給の自動付与・フレックスの時間外・アラート）は `src/biz/labor.js`（アプリと共通）

## 手元で動かす

```
cd server && npm ci
npx wrangler d1 execute bullshitjobs-biz --local --file=schema.sql
npx wrangler dev --local --port 4577
```
