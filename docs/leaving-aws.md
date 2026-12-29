# 本專案不再使用 AWS

課程 skill（`aws-secrets-best-practice`、`m3-domain`、`m4-*`）仍以 AWS 為例。**在這個專案，以本文件為準。**

| 用途 | 課程做法 | 本專案做法 |
|---|---|---|
| 推送程式碼 | AWS Secrets Manager 裡的 GitHub PAT | GitHub 連接器，不需要 token |
| Stripe、Supabase、OpenAI 金鑰 | OpenAI 金鑰先存 AWS 再複製到 Vercel | 直接放 Vercel 環境變數（Sensitive） |
| 自訂網域 DNS（M3） | Route 53 | Cloudflare（`asusucloud.com` 已在那裡代管） |
| 照片 | — | Supabase Storage |

執行期程式從未呼叫 AWS，所以關閉 AWS 不會影響網站。

## 網域

- 正式網域：`barber.asusucloud.com`（已加入 Vercel 專案）
- Cloudflare DNS：`CNAME`，名稱 `barber`，目標 `6abd00a2c57b660f.vercel-dns-017.com`，Proxy 關閉（DNS only）

## Vercel 環境變數（Production）

`VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`、`SUPABASE_SECRET_KEY`、`STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`、`OPENAI_API_KEY`、`OPENAI_MODEL`

除了 `VITE_` 開頭的兩個，其餘都只能給伺服器用，**絕對不要**加上 `VITE_` 前綴。
