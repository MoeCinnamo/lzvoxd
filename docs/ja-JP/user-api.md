# ユーザーバックエンド API

`internal/user/user.js` および `app_Run` が起動する別ポートの HTTP サーバーを説明します。

## 1. 設定（`config.json`）

`config.json` の `user` ブロックで設定します（`token` および `enabled` フィールドはありません）：

```json
{
  "user": {
    "host": "0.0.0.0",
    "port": 27320
  }
}
```

- `user.host`：バインドアドレス（既定 `"0.0.0.0"`）。
- `user.port`：バインドポート（既定 `27320`、`1..65535`、`device.port` と異なる必要があります）。

## 2. ユーザー保存とパスワードハッシュ

ユーザーデータは `config.baseDir` からの相対パス `data/users.json` に保存されます：

```json
{
  "users": [
    {
      "username": "alice",
      "passwordHash": "$argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>"
    }
  ]
}
```

- **二段階ハッシュ**：フロントエンドでハッシュ化した `passwordHash` を送信し、バックエンドが **Argon2id**（PHC 形式）で再ハッシュして検証します。
- **musl libc / Alpine 互換**：ネイティブ C++ アドオンを使わず、Node.js 組み込みの `node:crypto` `argon2`（Node.js 26+）を使用します。
- **インメモリ Session**：Session はメモリ内のみに保持され、サーバー再起動時に全件無効化されます。

## 3. エンドポイント

### `GET /api`

- **レスポンス `200 OK`**：
```json
{ "code": 200, "message": "OK" }
```

### `POST /api/login`

- **リクエストボディ（`application/json`）**：
```json
{
  "username": "alice",
  "passwordHash": "<フロントエンドでハッシュ化したパスワード>",
  "remember": false
}
```
  - `remember` が `true` の場合は **7 日間**（`604800` 秒）、それ以外は **24 時間**（`86400` 秒）有効です。

- **レスポンス `200 OK`**：
  - ヘッダー：`Set-Cookie: Authentication=<sessionId>; HttpOnly; SameSite=Lax; Path=/; Max-Age=<ttl>`
  - ボディ：
```json
{
  "code": 200,
  "message": "OK",
  "username": "alice",
  "expiresAt": "2026-12-28T12:00:00.000Z"
}
```
- エラー応答：`400`（不正な JSON / 必須項目不足）、`401`（認証失敗 / `data/users.json` 不在）、`404`（未定義パス）、`405`（非対応メソッド）。

- `GET /api/agents/list`：ログイン中ユーザーが所有するエージェント一覧を取得（`Cookie: Authentication=<sessionId>` 必須）。`200` `{"code":200,"agents":[...],"message":"OK"}` を返却。
- `POST /api/agents/add`：`{"name":"<名前>"}` を送信してエージェントを追加。`201` `{"code":201,"message":"OK"}` を返却。
- `DELETE /api/agents/delete`：`?id=0` または `{"id":0}` で所有エージェントを削除。`200` `{"code":200,"message":"OK"}` を返却。

## 4. Session 検証

認証が必要な後続リクエストでは以下を送信します：

```http
Cookie: Authentication=<sessionId>
```
