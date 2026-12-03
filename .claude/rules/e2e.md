---
paths:
  - "tests/e2e/**"
  - "playwright.config.mjs"
---

# E2E テスト（Playwright）

- 流す環境は自分用（`COMPOSE_PROJECT_NAME=wpem-<作業名>` と `WP_PORT` の両方）。8088 の共有の環境に対して流さない。`wpPhp()`・`wp()` は、コンテナのポートがテストの URL と違うと止まる。
- 手元では変更に関係するファイルだけを流す。全体は CI が流す。
- 共通の操作は `tests/e2e/helpers.mjs` を使う（`openManager`・`createPage`・`deletePages`・`unique`・`toast`・`wpPhp`・`asRole`・`getAsRole`・`holdRequests` など）。通知は `.wpem-toast` を直接書かずに `toast(page, text, kind)` で取る。同じ名前の関数をテストのファイルで定義し直さない。
- 作るものの名前は `unique('Prefix')` で一意にする。作ったものは `afterAll` か `finally` で消す（テストが途中で落ちても消せる形にする）。
- **時間で待たない**（`waitForTimeout` や「描画 1 回分」で待たない）。画面の状態（`expect(...).toHaveAttribute` など）か、特定の応答（`page.waitForResponse`）で待つ。非同期の処理が終わったことが画面で見分けられないときは、終わると変わる状態をテストの手順で作ってから待つ。
  - 時間がたつと変わる振る舞い（文字の入力のまとまりの区切り・一定時間後の更新など）は、`page.clock.install()` してから `page.clock.fastForward()` で時計を進める。
  - 例外は「起きないこと」（要求を送らない・古い応答を反映しない）の確認だけ。起きるならそれまでに済んでいるはずの出来事（応答の到着・表示）を状態で待ってから、`waitForNothingToHappen(page, ms)`（helpers）で待って確かめる。`waitForTimeout` を直接書かない。
- テストの名前は、確かめる振る舞いを日本語の文で書く。
- 見た目の比較（`visual.spec.mjs`）の基準画像は CI の環境で作る。手元で作り直さない。日時など変わる文字は `freezeVolatileText` で固定する。
- 手元で `net::ERR_NETWORK_CHANGED` や `.wpem-shell` が見つからないで落ちたら、ほかの作業の Docker によるもの。流し直し、待ち時間を足して「直さない」。
- `.spec.mjs` を足したら、CI での割り当て（`tests/e2e/shard-durations.json`）は、次に測り直すまで 60 秒として扱われる（`node scripts/e2e-shard.mjs --plan 6` で確かめられる）。
