"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

process.env.DATABASE_URL ||= "postgres://pc_test:pc_test@127.0.0.1:5432/puerta_costa_test";
process.env.APP_STAGE = "staging";
process.env.NODE_ENV = "test";
process.env.STAGING_BASIC_USER = "worker-test";
process.env.STAGING_BASIC_PASSWORD = "worker-test-password-with-more-than-24-chars";
process.env.ALLOWED_ORIGINS = "https://puerta-costa.test";
delete process.env.PC_WORKERS_RUNTIME;

const { app, setStaticAssetsBinding } = require("../server-postgres");

function authHeader() {
  return "Basic " + Buffer.from(
    process.env.STAGING_BASIC_USER + ":" + process.env.STAGING_BASIC_PASSWORD
  ).toString("base64");
}

test("Worker assets remain behind Basic Auth, keep private headers, and exclude backend files", async (t) => {
  const requested = [];
  setStaticAssetsBinding({
    async fetch(request) {
      requested.push(new URL(request.url).pathname);
      return new Response("asset:" + new URL(request.url).pathname, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "public, max-age=3600"
        }
      });
    }
  });

  const server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  });

  const unauthorized = await fetch(base + "/admin.html");
  assert.equal(unauthorized.status, 401);
  assert.equal(requested.length, 0);

  const headers = { Authorization: authHeader() };
  const admin = await fetch(base + "/admin.html", { headers });
  assert.equal(admin.status, 200);
  assert.equal(await admin.text(), "asset:/admin.html");
  assert.equal(admin.headers.get("x-content-type-options"), "nosniff");

  const privatePage = await fetch(base + "/opinar.html", { headers });
  assert.equal(privatePage.status, 200);
  assert.equal(privatePage.headers.get("cache-control"), "private, no-store");
  assert.equal(privatePage.headers.get("referrer-policy"), "no-referrer");

  const backend = await fetch(base + "/backend/server-postgres.js", { headers });
  assert.equal(backend.status, 404);
  const privateText = await fetch(base + "/imagenes/about.txt", { headers });
  assert.equal(privateText.status, 404);
  assert.deepEqual(requested, ["/admin.html", "/opinar.html"]);

  const sameOriginPreflight = await fetch(base + "/auth/login", {
    method: "OPTIONS",
    headers: {
      ...headers,
      Origin: base,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type"
    }
  });
  assert.equal(sameOriginPreflight.status, 204);
  assert.equal(sameOriginPreflight.headers.get("access-control-allow-origin"), base);

  const foreignPreflight = await fetch(base + "/auth/login", {
    method: "OPTIONS",
    headers: {
      ...headers,
      Origin: "https://attacker.example",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type"
    }
  });
  assert.equal(foreignPreflight.status, 403);
  assert.equal(foreignPreflight.headers.get("access-control-allow-origin"), null);
});
