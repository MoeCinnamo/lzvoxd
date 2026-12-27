# 用户后台接口

涵盖 `internal/user/user.js` 以及由 `app_Run` 启动的独立 HTTP 服务。

## 1. 配置（`config.json`）

用户后台在独立端口运行，通过 `config.json` 的 `user` 块配置（无 `token` 与 `enabled` 字段）：

```json
{
  "user": {
    "host": "0.0.0.0",
    "port": 27320
  }
}
```

- `user.host`：监听地址（默认 `"0.0.0.0"`）。
- `user.port`：监听端口（默认 `27320`，整数 `1..65535`，且不能与主服务 `device.port` 相同）。

## 2. 数据目录、用户组与首次启动初始化

`data/` 目录解析规则：
- 编译为独立可执行文件：与可执行文件同级（`<executableDir>/data`）
- 源码运行（`node`）：与源码根目录同级（`<sourceRoot>/data`）

目录下包含两个文件：

- `data/groups.json`（组 `id: 0` 为管理员组）：
```json
[
  {
    "id": 0,
    "name": "administrators"
  }
]
```

- `data/users.json`（用户 `id: 0` 为管理员用户）：
```json
[
  {
    "id": 0,
    "username": "admin",
    "passwordHash": "$argon2id$v=19$m=65536,t=3,p=1$<salt>$<hash>",
    "groups": [0]
  }
]
```

- `data/agents.json`（绑定所属用户 `userId` 的智能体）：
```json
[
  {
    "id": 0,
    "name": "小智",
    "userId": 0
  }
]
```

- **首次启动初始化**：当 `data/users.json` 不存在或不包含 `id: 0` 的管理员用户时，启动时会在终端提示输入管理员用户名与密码：
```text
lzvoxd version dev <git_hash>

To get started, you need to set up administrative users
username>
password>
```
- **二次哈希校验**：前端先对密码做 `SHA-256`（小写十六进制）并提交 `passwordHash`，后端使用 **Argon2id**（标准 PHC 格式）对该哈希进行二次加密后存入/比对 `data/users.json`。
- **musl libc / Alpine 兼容**：使用 Node.js 内置 `node:crypto` 的 `argon2` API（Node.js 26+），不依赖原生 C++ 插件。
- **内存 Session**：登录 Session 仅保存在内存中，服务重启后全部失效，用户需重新登录。

## 3. 接口说明

### `GET /api`

用户后台接口连通性检查。

- **响应 `200 OK`**：
```json
{ "code": 200, "message": "OK" }
```

### `POST /api/login`

用户登录并创建内存 Session，同时通过 `Authentication` Cookie 返回会话标识。

- **请求体（`application/json`）**：
```json
{
  "username": "alice",
  "passwordHash": "<前端加密后的密码哈希>",
  "remember": false
}
```
  - `username`（string，必填）：用户名。
  - `passwordHash`（string，必填）：前端加密后的密码哈希。
  - `remember`（boolean，可选）：为 `true` 时 Session 有效期为 **7 天**（`604800` 秒）；否则默认 **24 小时**（`86400` 秒）。

- **响应 `200 OK`**：
  - 响应头：`Set-Cookie: Authentication=<sessionId>; HttpOnly; SameSite=Lax; Path=/; Max-Age=<ttl>`
  - 响应体：
```json
{
  "code": 200,
  "message": "OK",
  "username": "alice",
  "expiresAt": "2026-12-28T12:00:00.000Z"
}
```

- **错误响应**：
  - `400 Bad Request`：JSON 无效、请求体过大，或缺少 `username` / `passwordHash`。
  - `401 Unauthorized`：用户不存在、`data/users.json` 缺失，或密码哈希校验失败。
  - `405 Method Not Allowed`：`/api` 或 `/api/login` 使用了不支持的 HTTP 方法。
  - `404 Not Found`：未知路径。

### `GET /api/agents/list`

获取当前登录用户拥有的智能体列表（需携带 `Cookie: Authentication=<sessionId>`）。

- **响应 `200 OK`**：
```json
{
  "code": 200,
  "agents": [
    { "id": 0, "name": "小智", "userId": 0 }
  ],
  "message": "OK"
}
```
- **错误响应**：`401 Unauthorized`、`405 Method Not Allowed`。

### `POST /api/agents/add`

添加智能体并绑定至当前登录用户（需携带 `Cookie: Authentication=<sessionId>`）。

- **请求体（`application/json`）**：
```json
{
  "name": "小智"
}
```
- **响应 `201 Created`**：
```json
{
  "code": 201,
  "message": "OK"
}
```
- **错误响应**：`400 Bad Request`（JSON 无效或缺少 `name`）、`401 Unauthorized`、`405 Method Not Allowed`。

### `DELETE /api/agents/delete`

删除当前登录用户拥有的智能体（需携带 `Cookie: Authentication=<sessionId>`）。通过查询参数（`?id=0`）或 JSON 请求体（`{ "id": 0 }`）传入智能体 ID。

- **响应 `200 OK`**：
```json
{
  "code": 200,
  "message": "OK"
}
```
- **错误响应**：`400 Bad Request`（缺少或无效的 `id`）、`401 Unauthorized`、`404 Not Found`（不存在或无权操作）、`405 Method Not Allowed`。

## 4. Session 校验

后续需要鉴权的请求通过 Cookie 携带会话标识：

```http
Cookie: Authentication=<sessionId>
```

内部辅助函数 `user_VerifyRequestSession(req, sessionStore)` 会读取 `Cookie` 中的 `Authentication` 并与内存 Session 表进行比对，自动清理已过期条目。
