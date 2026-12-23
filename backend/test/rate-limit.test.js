"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter } = require("../rate-limit");

function request(limiter, { ip = "192.0.2.10", path = "/reservas", headers: requestHeaders = {} } = {}) {
  const headers = {};
  let statusCode = 200;
  let body;
  let passed = false;
  const response = {
    setHeader(name, value) { headers[name.toLowerCase()] = String(value); },
    status(value) { statusCode = value; return this; },
    json(value) { body = value; return this; }
  };
  limiter({ ip, path, headers: requestHeaders }, response, () => { passed = true; });
  return { headers, statusCode, body, passed };
}

test("el límite de autenticación se comparte entre rutas /auth", () => {
  const limiter = createRateLimiter({ authLimit: 1, generalLimit: 5 });
  assert.equal(request(limiter, { path: "/auth/login" }).passed, true);
  const blocked = request(limiter, { path: "/auth/session" });
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.passed, false);
  assert.equal(blocked.headers["retry-after"], "60");
});

test("las rutas generales comparten contador por IP y separan clientes", () => {
  const limiter = createRateLimiter({ generalLimit: 1 });
  assert.equal(request(limiter, { path: "/reservas" }).passed, true);
  assert.equal(request(limiter, { path: "/disponibilidad" }).statusCode, 429);
  assert.equal(request(limiter, { ip: "192.0.2.11", path: "/reservas" }).passed, true);
});

test("los contadores se reinician al vencer la ventana", () => {
  let currentTime = 1_000;
  const limiter = createRateLimiter({
    generalLimit: 1,
    windowMs: 60_000,
    now: () => currentTime
  });
  assert.equal(request(limiter).passed, true);
  assert.equal(request(limiter).statusCode, 429);
  currentTime += 60_000;
  assert.equal(request(limiter).passed, true);
});

test("el almacenamiento queda acotado y expulsa la entrada menos reciente", () => {
  const limiter = createRateLimiter({ generalLimit: 1, maxEntries: 2 });
  assert.equal(request(limiter, { ip: "192.0.2.1", path: "/reservas" }).passed, true);
  assert.equal(request(limiter, { ip: "192.0.2.2", path: "/reservas" }).passed, true);
  assert.equal(request(limiter, { ip: "192.0.2.1", path: "/reservas" }).statusCode, 429); // refresca la entrada 1
  assert.equal(request(limiter, { ip: "192.0.2.3", path: "/reservas" }).passed, true); // expulsa la entrada 2
  assert.equal(limiter.storeSize, 2);
  assert.equal(request(limiter, { ip: "192.0.2.2", path: "/reservas" }).passed, true); // la entrada expulsada empieza limpia
  assert.equal(limiter.storeSize, 2);
});

test("rechaza configuración inválida", () => {
  assert.throws(() => createRateLimiter({ maxEntries: 0 }), /maxEntries/);
  assert.throws(() => createRateLimiter({ authLimit: -1 }), /authLimit/);
  assert.throws(() => createRateLimiter({ now: 42 }), /now/);
});

test("los intentos fallidos de Basic Auth comparten el límite estricto entre páginas protegidas", () => {
  const limiter = createRateLimiter({
    authLimit: 2,
    generalLimit: 5,
    isAuthRequest: (req) => req.headers.authorization !== "Basic valido"
  });
  assert.equal(request(limiter, { path: "/admin.html" }).passed, true);
  assert.equal(request(limiter, { path: "/bootstrap.html" }).passed, true);
  assert.equal(request(limiter, { path: "/chofer.html" }).statusCode, 429);
  assert.equal(request(limiter, {
    path: "/admin.html",
    headers: { authorization: "Basic valido" }
  }).passed, true);
});
