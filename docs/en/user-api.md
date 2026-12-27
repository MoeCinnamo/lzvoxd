# User Backend API

Covers `internal/user/user.js` and the separate HTTP listener started by `app_Run`.

## 1. Configuration (`config.json`)

The user backend runs on its own port under the `user` block (no `token` or `enabled` field):

```json
{
  "user": {
    "host": "0.0.0.0",
    "port": 27320
  }
}
```

- `user.host`: Bind address (default `"0.0.0.0"`).
- `user.port`: Bind port (default `27320`, integer `1..65535`, must differ from `device.port`).

## 2. Data Directory, Users, Groups & First-Run Setup

The `data/` directory is resolved as:
- Compiled standalone executable: `<executableDir>/data`
- Running from source (`node`): `<sourceRoot>/data`

It contains two files:

- `data/groups.json` (group `id: 0` is the administrator group):
```json
[
  {
    "id": 0,
    "name": "administrators"
  }
]
```

- `data/users.json` (user `id: 0` is the administrator user):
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

- `data/agents.json` (agents bound to owner `userId`):
```json
[
  {
    "id": 0,
    "name": "XiaoZhi",
    "userId": 0
  }
]
```

- **First-run setup**: When `data/users.json` does not exist or contains no user with `id: 0`, startup prompts interactively for the admin username and password:
```text
lzvoxd version dev <git_hash>

To get started, you need to set up administrative users
username>
password>
```
- **Two-stage hashing**: The frontend computes `SHA-256` (lowercase hex) of the user's password and sends it as `passwordHash`. The backend hashes that value again using **Argon2id** (PHC string format) and stores/verifies it against `data/users.json`.
- **musl libc / Alpine compatibility**: Uses Node.js built-in `node:crypto` `argon2` (Node.js 26+) with zero native C++ addons.
- Sessions are kept **strictly in memory**. Restarting the server invalidates all active sessions and requires users to log in again.

## 3. Endpoints

### `GET /api`

Health / reachability check for the user backend.

- **Response `200 OK`**:
```json
{ "code": 200, "message": "OK" }
```

### `POST /api/login`

Authenticates a user and creates an in-memory session bound to the `Authentication` cookie.

- **Request Body (`application/json`)**:
```json
{
  "username": "alice",
  "passwordHash": "<frontend-hashed-password>",
  "remember": false
}
```
  - `username` (string, required): Account name.
  - `passwordHash` (string, required): Client-side pre-hashed password string.
  - `remember` (boolean, optional): When `true`, session lifetime is **7 days** (`604800` seconds); otherwise **24 hours** (`86400` seconds).

- **Response `200 OK`**:
  - Header: `Set-Cookie: Authentication=<sessionId>; HttpOnly; SameSite=Lax; Path=/; Max-Age=<ttl>`
  - Body:
```json
{
  "code": 200,
  "message": "OK",
  "username": "alice",
  "expiresAt": "2026-12-28T12:00:00.000Z"
}
```

- **Error Responses**:
  - `400 Bad Request`: Invalid JSON, oversized body, or missing `username` / `passwordHash`.
  - `401 Unauthorized`: Unknown user, missing `data/users.json`, or password hash mismatch.
  - `405 Method Not Allowed`: Unsupported HTTP method for `/api` or `/api/login`.
  - `404 Not Found`: Unknown route.

### `GET /api/agents/list`

Returns the list of agents owned by the authenticated user (requires `Cookie: Authentication=<sessionId>`).

- **Response `200 OK`**:
```json
{
  "code": 200,
  "agents": [
    { "id": 0, "name": "XiaoZhi", "userId": 0 }
  ],
  "message": "OK"
}
```
- **Error Responses**: `401 Unauthorized`, `405 Method Not Allowed`.

### `POST /api/agents/add`

Creates a new agent bound to the authenticated user (requires `Cookie: Authentication=<sessionId>`).

- **Request Body (`application/json`)**:
```json
{
  "name": "XiaoZhi"
}
```
- **Response `201 Created`**:
```json
{
  "code": 201,
  "message": "OK"
}
```
- **Error Responses**: `400 Bad Request` (invalid JSON or missing `name`), `401 Unauthorized`, `405 Method Not Allowed`.

### `DELETE /api/agents/delete`

Deletes an agent owned by the authenticated user (requires `Cookie: Authentication=<sessionId>`). Pass the agent ID via query string (`?id=0`) or JSON body (`{ "id": 0 }`).

- **Response `200 OK`**:
```json
{
  "code": 200,
  "message": "OK"
}
```
- **Error Responses**: `400 Bad Request` (invalid or missing `id`), `401 Unauthorized`, `404 Not Found` (agent does not exist or belongs to another user), `405 Method Not Allowed`.

## 4. Session Verification

Subsequent authenticated requests send the cookie header:

```http
Cookie: Authentication=<sessionId>
```

Internal helper `user_VerifyRequestSession(req, sessionStore)` validates the cookie value against the in-memory session map and automatically discards expired entries.
