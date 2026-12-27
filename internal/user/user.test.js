import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import test from "node:test";

import {
  USER_ADMIN_GROUP_ID,
  USER_ADMIN_ID,
  USER_SESSION_COOKIE_NAME,
  USER_SESSION_REMEMBER_TTL_SECONDS,
  USER_SESSION_TTL_SECONDS,
  user_ClientHashPassword,
  user_CreateHandler,
  user_CreateSessionStore,
  user_HashPassword,
  user_LoadAgents,
  user_LoadGroups,
  user_NeedsSetup,
  user_ParseCookies,
  user_ResolveDataDir,
  user_SetupAdminInteractive,
  user_VerifyPassword,
  user_VerifyRequestSession,
} from "./user.js";

test("user_HashPassword produces standard Argon2id PHC string and verifies accurately", async () => {
  const clientHash = "5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8";
  const phc = await user_HashPassword(clientHash);

  assert.match(phc, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
  assert.equal(await user_VerifyPassword(clientHash, phc), true);
  assert.equal(await user_VerifyPassword("wrong-hash", phc), false);
  assert.equal(await user_VerifyPassword("", phc), false);
  assert.equal(await user_VerifyPassword(clientHash, "not-a-phc-string"), false);
  await assert.rejects(() => user_HashPassword(""), /non-empty/);
});

test("user_CreateSessionStore enforces 24h default TTL and 7d remember TTL", () => {
  const store = user_CreateSessionStore();
  const sDefault = store.create("alice", false);
  assert.equal(sDefault.ttlSeconds, USER_SESSION_TTL_SECONDS);
  assert.equal(store.get(sDefault.sessionId)?.username, "alice");

  const sRemember = store.create("bob", true);
  assert.equal(sRemember.ttlSeconds, USER_SESSION_REMEMBER_TTL_SECONDS);
  assert.equal(store.size(), 2);

  // Force expiration
  sDefault.expiresAt = Date.now() - 1;
  assert.equal(store.get(sDefault.sessionId), null);
  assert.equal(store.size(), 1);

  store.delete(sRemember.sessionId);
  assert.equal(store.size(), 0);
});

test("user_ParseCookies and user_VerifyRequestSession match Authentication cookie", () => {
  assert.deepEqual(user_ParseCookies(undefined), {});
  assert.deepEqual(user_ParseCookies("foo=bar; Authentication=abc123; baz=hello%20world"), {
    foo: "bar",
    Authentication: "abc123",
    baz: "hello world",
  });

  const store = user_CreateSessionStore();
  const session = store.create("alice", false);
  const validReq = { headers: { cookie: `other=1; ${USER_SESSION_COOKIE_NAME}=${session.sessionId}` } };
  const invalidReq = { headers: { cookie: `${USER_SESSION_COOKIE_NAME}=invalid-token` } };

  assert.equal(user_VerifyRequestSession(validReq, store)?.username, "alice");
  assert.equal(user_VerifyRequestSession(invalidReq, store), null);
});

test("user_CreateHandler serves GET /api and POST /api/login with Argon2id and cookies", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-user-test-"));
  const dataDir = path.join(tempDir, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const clientHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const storedHash = await user_HashPassword(clientHash);
  fs.writeFileSync(
    path.join(dataDir, "users.json"),
    JSON.stringify([{ username: "alice", passwordHash: storedHash }])
  );

  const { handleRequest, sessionStore } = user_CreateHandler({ dataDir });
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // GET /api
    const pingRes = await fetch(`${baseUrl}/api`);
    assert.equal(pingRes.status, 200);
    assert.deepEqual(await pingRes.json(), { code: 200, message: "OK" });

    // POST /api returns 405
    const pingPostRes = await fetch(`${baseUrl}/api`, { method: "POST" });
    assert.equal(pingPostRes.status, 405);

    // Invalid body
    const badJsonRes = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad",
    });
    assert.equal(badJsonRes.status, 400);

    // Missing fields
    const missingRes = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice" }),
    });
    assert.equal(missingRes.status, 400);

    // Unknown user
    const unknownRes = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "nobody", passwordHash: clientHash }),
    });
    assert.equal(unknownRes.status, 401);

    // Wrong password hash
    const wrongRes = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice", passwordHash: "deadbeef" }),
    });
    assert.equal(wrongRes.status, 401);

    // Successful login (default 24h)
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice", passwordHash: clientHash }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = await loginRes.json();
    assert.equal(loginJson.code, 200);
    assert.equal(loginJson.message, "OK");
    assert.equal(loginJson.username, "alice");
    assert.ok(loginJson.expiresAt);
    const setCookie = loginRes.headers.get("set-cookie") || "";
    assert.match(setCookie, /^Authentication=[0-9a-f]{64};/);
    assert.ok(setCookie.includes("HttpOnly"));
    assert.ok(setCookie.includes(`Max-Age=${USER_SESSION_TTL_SECONDS}`));

    const token = setCookie.split(";")[0].split("=")[1];
    assert.equal(sessionStore.get(token)?.username, "alice");

    // Successful login with remember: true (7d)
    const rememberRes = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice", passwordHash: clientHash, remember: true }),
    });
    assert.equal(rememberRes.status, 200);
    const rememberCookie = rememberRes.headers.get("set-cookie") || "";
    assert.ok(rememberCookie.includes(`Max-Age=${USER_SESSION_REMEMBER_TTL_SECONDS}`));

    // Unknown route -> 404
    const notFoundRes = await fetch(`${baseUrl}/api/unknown`);
    assert.equal(notFoundRes.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("user_CreateHandler returns 401 when data/users.json is missing", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-user-missing-"));
  const { handleRequest } = user_CreateHandler({ dataDir: path.join(tempDir, "data") });
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice", passwordHash: "abc" }),
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("user_ResolveDataDir, user_NeedsSetup, and user_SetupAdminInteractive create admin user and group", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-user-setup-"));
  const dataDir = path.join(tempDir, "data");

  try {
    assert.equal(user_ResolveDataDir({ dataDir }), dataDir);
    assert.ok(user_ResolveDataDir().endsWith(path.join(path.sep, "data")));
    assert.equal(user_NeedsSetup(dataDir), true);

    const input = Readable.from(["admin\n", "secret123\n"]);
    let outputText = "";
    const output = new Writable({
      write(chunk, _encoding, callback) {
        outputText += chunk.toString("utf8");
        callback();
      },
    });

    const result = await user_SetupAdminInteractive({
      dataDir,
      input,
      output,
      gitHash: "abc1234",
    });

    assert.equal(result.username, "admin");
    assert.ok(outputText.includes("lzvoxd version dev abc1234\n\n"));
    assert.ok(outputText.includes("To get started, you need to set up administrative users\n"));
    assert.ok(outputText.includes("username> "));
    assert.ok(outputText.includes("password> "));
    assert.equal(user_NeedsSetup(dataDir), false);

    const groups = user_LoadGroups(result.groupsFilePath);
    assert.deepEqual(groups, [{ id: USER_ADMIN_GROUP_ID, name: "administrators" }]);

    const usersJson = JSON.parse(fs.readFileSync(result.usersFilePath, "utf8"));
    assert.ok(Array.isArray(usersJson));
    assert.equal(usersJson.length, 1);
    const admin = usersJson[0];
    assert.equal(admin.id, USER_ADMIN_ID);
    assert.equal(admin.username, "admin");
    assert.deepEqual(admin.groups, [USER_ADMIN_GROUP_ID]);
    assert.equal(
      await user_VerifyPassword(user_ClientHashPassword("secret123"), admin.passwordHash),
      true
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("user_CreateHandler supports authenticated agent list, add, and delete scoped by userId", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-agents-test-"));
  const dataDir = path.join(tempDir, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const aliceClientHash = user_ClientHashPassword("alice-pass");
  const bobClientHash = user_ClientHashPassword("bob-pass");
  const [aliceHash, bobHash] = await Promise.all([
    user_HashPassword(aliceClientHash),
    user_HashPassword(bobClientHash),
  ]);
  fs.writeFileSync(
    path.join(dataDir, "users.json"),
    JSON.stringify([
      { id: 0, username: "alice", passwordHash: aliceHash, groups: [0] },
      { id: 1, username: "bob", passwordHash: bobHash, groups: [] },
    ])
  );

  const { handleRequest } = user_CreateHandler({ dataDir });
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Unauthenticated requests -> 401
    assert.equal((await fetch(`${baseUrl}/api/agents/list`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/agents/add`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "unauth" }),
        })
      ).status,
      401
    );
    assert.equal((await fetch(`${baseUrl}/api/agents/delete?id=0`, { method: "DELETE" })).status, 401);

    // Login as Alice and Bob
    const aliceLogin = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "alice", passwordHash: aliceClientHash }),
    });
    const aliceCookie = (aliceLogin.headers.get("set-cookie") || "").split(";")[0];

    const bobLogin = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "bob", passwordHash: bobClientHash }),
    });
    const bobCookie = (bobLogin.headers.get("set-cookie") || "").split(";")[0];

    // Add missing name -> 400
    const badAdd = await fetch(`${baseUrl}/api/agents/add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: aliceCookie },
      body: JSON.stringify({ name: "   " }),
    });
    assert.equal(badAdd.status, 400);

    // Alice adds an agent -> 201
    const addRes1 = await fetch(`${baseUrl}/api/agents/add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: aliceCookie },
      body: JSON.stringify({ name: "Alice Bot" }),
    });
    assert.equal(addRes1.status, 201);
    assert.deepEqual(await addRes1.json(), { code: 201, message: "OK" });

    // Bob adds an agent -> 201
    const addRes2 = await fetch(`${baseUrl}/api/agents/add`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: bobCookie },
      body: JSON.stringify({ name: "Bob Bot" }),
    });
    assert.equal(addRes2.status, 201);
    assert.deepEqual(await addRes2.json(), { code: 201, message: "OK" });

    // Alice only sees her own agent
    const aliceListRes = await fetch(`${baseUrl}/api/agents/list`, {
      headers: { Cookie: aliceCookie },
    });
    assert.equal(aliceListRes.status, 200);
    assert.deepEqual(await aliceListRes.json(), {
      code: 200,
      agents: [{ id: 0, name: "Alice Bot", userId: 0 }],
      message: "OK",
    });

    // Bob cannot delete Alice's agent -> 404
    const crossDelRes = await fetch(`${baseUrl}/api/agents/delete?id=0`, {
      method: "DELETE",
      headers: { Cookie: bobCookie },
    });
    assert.equal(crossDelRes.status, 404);

    // Alice deletes her agent via query param -> 200
    const delRes1 = await fetch(`${baseUrl}/api/agents/delete?id=0`, {
      method: "DELETE",
      headers: { Cookie: aliceCookie },
    });
    assert.equal(delRes1.status, 200);
    assert.deepEqual(await delRes1.json(), { code: 200, message: "OK" });

    // Bob deletes his agent via JSON body -> 200
    const delRes2 = await fetch(`${baseUrl}/api/agents/delete`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Cookie: bobCookie },
      body: JSON.stringify({ id: 1 }),
    });
    assert.equal(delRes2.status, 200);
    assert.deepEqual(await delRes2.json(), { code: 200, message: "OK" });

    // File is empty top-level array
    assert.deepEqual(user_LoadAgents(path.join(dataDir, "agents.json")), []);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("user_CreateHandler echoes Origin for CORS preflight and responses based on allowAll and allowOrigins", async () => {
  async function withUserServer(config, fn) {
    const { handleRequest } = user_CreateHandler(config);
    const server = http.createServer((req, res) => {
      handleRequest(req, res).catch((err) => {
        res.writeHead(500);
        res.end(String(err));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      await fn(baseUrl);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  // allowAll: true echoes any Origin and never returns '*'
  await withUserServer(
    { userCorsAllowAll: true, userCorsAllowOrigins: [] },
    async (baseUrl) => {
      const origin = "http://127.0.0.1:34524";
      const preflight = await fetch(`${baseUrl}/api/login`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
      assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
      assert.equal(preflight.headers.get("access-control-allow-headers"), "content-type");
      assert.equal(preflight.headers.get("vary"), "Origin");
      assert.ok(preflight.headers.get("access-control-allow-methods")?.includes("POST"));

      const getRes = await fetch(`${baseUrl}/api`, { headers: { Origin: origin } });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get("access-control-allow-origin"), origin);
      assert.equal(getRes.headers.get("access-control-allow-credentials"), "true");
      assert.equal(getRes.headers.get("vary"), "Origin");
    }
  );

  // allowAll: false echoes only allowlisted Origins
  await withUserServer(
    { userCorsAllowAll: false, userCorsAllowOrigins: ["http://127.0.0.1:34524"] },
    async (baseUrl) => {
      const allowedOrigin = "http://127.0.0.1:34524";
      const blockedOrigin = "http://evil.example.com";

      const allowedPreflight = await fetch(`${baseUrl}/api/login`, {
        method: "OPTIONS",
        headers: { Origin: allowedOrigin },
      });
      assert.equal(allowedPreflight.status, 204);
      assert.equal(allowedPreflight.headers.get("access-control-allow-origin"), allowedOrigin);
      assert.equal(allowedPreflight.headers.get("access-control-allow-credentials"), "true");

      const blockedPreflight = await fetch(`${baseUrl}/api/login`, {
        method: "OPTIONS",
        headers: { Origin: blockedOrigin },
      });
      assert.equal(blockedPreflight.status, 204);
      assert.equal(blockedPreflight.headers.get("access-control-allow-origin"), null);
      assert.equal(blockedPreflight.headers.get("access-control-allow-credentials"), null);

      const blockedGet = await fetch(`${baseUrl}/api`, { headers: { Origin: blockedOrigin } });
      assert.equal(blockedGet.status, 200);
      assert.equal(blockedGet.headers.get("access-control-allow-origin"), null);
      assert.equal(blockedGet.headers.get("access-control-allow-credentials"), null);
    }
  );
});

test("user_CreateHandler sets SameSite=None; Secure for cross-site login and SameSite=Lax for same-site login", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lzvoxd-cookie-samesite-"));
  const dataDir = path.join(tempDir, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const clientHash = user_ClientHashPassword("secret");
  const storedHash = await user_HashPassword(clientHash);
  fs.writeFileSync(
    path.join(dataDir, "users.json"),
    JSON.stringify([{ id: 0, username: "admin", passwordHash: storedHash, groups: [0] }])
  );

  const { handleRequest } = user_CreateHandler({
    dataDir,
    userCorsAllowAll: true,
    userCorsAllowOrigins: [],
  });
  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  try {
    // Same-site (127.0.0.1 -> 127.0.0.1)
    const sameSiteRes = await fetch(`http://127.0.0.1:${port}/api/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://127.0.0.1:34524",
      },
      body: JSON.stringify({ username: "admin", passwordHash: clientHash }),
    });
    assert.equal(sameSiteRes.status, 200);
    const sameSiteCookie = sameSiteRes.headers.get("set-cookie") || "";
    assert.ok(sameSiteCookie.includes("SameSite=Lax"));
    assert.ok(!sameSiteCookie.includes("SameSite=None"));

    // Cross-site (localhost -> 127.0.0.1)
    const crossSiteRes = await fetch(`http://127.0.0.1:${port}/api/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:34524",
      },
      body: JSON.stringify({ username: "admin", passwordHash: clientHash }),
    });
    assert.equal(crossSiteRes.status, 200);
    const crossSiteCookie = crossSiteRes.headers.get("set-cookie") || "";
    assert.ok(crossSiteCookie.includes("SameSite=None; Secure"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
