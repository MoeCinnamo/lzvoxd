# 使用者後台介面

涵蓋 `internal/user/user.js` 以及由 `app_Run` 啟動的獨立 HTTP 服務。

## 1. 設定（`config.json`）

使用者後台於獨立埠執行，透過 `config.json` 的 `user` 區塊設定（無 `token` 與 `enabled` 欄位）：

```json
{
  "user": {
    "host": "0.0.0.0",
    "port": 27320
  }
}
```

- `user.host`：監聽位址（預設 `"0.0.0.0"`）。
- `user.port`：監聽埠（預設 `27320`，整數 `1..65535`，且不能與主服務 `device.port` 相同）。

## 2. 使用者儲存與密碼雜湊

使用者資料存放於相對於設定/執行檔基準目錄（`config.baseDir`）的 `data/users.json`：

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

- **二次雜湊驗證**：前端先對密碼進行一次雜湊並送出 `passwordHash`，後端使用 **Argon2id**（標準 PHC 格式）進行二次加密後寫入/比對 `data/users.json`。
- **musl libc / Alpine 相容**：使用 Node.js 內建 `node:crypto` 的 `argon2` API（Node.js 26+），不依賴原生 C++ 擴充套件。
- **記憶體 Session**：登入 Session 僅存於記憶體中，服務重啟後全部失效，使用者需重新登入。

## 3. 介面說明

### `GET /api`

- **回應 `200 OK`**：
```json
{ "code": 200, "message": "OK" }
```

### `POST /api/login`

- **請求內容（`application/json`）**：
```json
{
  "username": "alice",
  "passwordHash": "<前端加密後的密碼雜湊>",
  "remember": false
}
```
  - `remember` 為 `true` 時 Session 有效期為 **7 天**（`604800` 秒）；否則預設 **24 小時**（`86400` 秒）。

- **回應 `200 OK`**：
  - 標頭：`Set-Cookie: Authentication=<sessionId>; HttpOnly; SameSite=Lax; Path=/; Max-Age=<ttl>`
  - 內容：
```json
{
  "code": 200,
  "message": "OK",
  "username": "alice",
  "expiresAt": "2026-12-28T12:00:00.000Z"
}
```
- 錯誤碼：`400`（參數/JSON 錯誤）、`401`（帳號或密碼錯誤 / 檔案缺失）、`404`（未知路徑）、`405`（方法不支援）。

- `GET /api/agents/list`：取得當前登入使用者擁有的智能體列表（需 `Cookie: Authentication=<sessionId>`），回傳 `200` `{"code":200,"agents":[...],"message":"OK"}`。
- `POST /api/agents/add`：傳入 `{"name":"<名稱>"}` 新增智能體並綁定當前使用者，回傳 `201` `{"code":201,"message":"OK"}`。
- `DELETE /api/agents/delete`：透過 `?id=0` 或請求體 `{"id":0}` 刪除自己擁有的智能體，回傳 `200` `{"code":200,"message":"OK"}`。

## 4. Session 驗證

後續請求透過 Cookie 攜帶：

```http
Cookie: Authentication=<sessionId>
```
