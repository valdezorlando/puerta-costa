"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function registeredRoutes() {
  const source = fs.readFileSync(path.join(__dirname, "..", "server-postgres.js"), "utf8");
  const declaration = /app\.(get|post|patch|put|delete)\(\s*(["'`])([^"'`]+)\2/g;
  const callback = /(?:async\s*)?\([^)]*\)\s*=>|(?:async\s*)?[A-Za-z_$][\w$]*\s*=>/;
  const routes = [];
  let match;

  while ((match = declaration.exec(source)) !== null) {
    const tail = source.slice(declaration.lastIndex, declaration.lastIndex + 800);
    const handlerStart = callback.exec(tail);
    assert.ok(handlerStart, "no se pudo identificar el handler de " + match[1] + " " + match[3]);
    routes.push({
      method: match[1].toUpperCase(),
      path: match[3],
      middleware: tail.slice(0, handlerStart.index)
    });
  }
  return routes;
}

test("el análisis estático detecta las rutas Express del backend", () => {
  assert.ok(registeredRoutes().length >= 40);
});

test("todas las rutas administrativas exigen sesión y rol admin", () => {
  const routes = registeredRoutes().filter((route) => route.path.startsWith("/admin/"));
  assert.ok(routes.length > 0);
  for (const route of routes) {
    assert.match(route.middleware, /requireAuth/, route.method + " " + route.path);
    assert.match(route.middleware, /requireRole\("admin"\)/, route.method + " " + route.path);
  }
});

test("todas las rutas de chofer exigen sesión y rol chofer", () => {
  const routes = registeredRoutes().filter((route) => route.path.startsWith("/chofer/"));
  assert.ok(routes.length > 0);
  for (const route of routes) {
    assert.match(route.middleware, /requireAuth/, route.method + " " + route.path);
    assert.match(route.middleware, /requireRole\("chofer"\)/, route.method + " " + route.path);
  }
});

test("toda mutación administrativa o de chofer exige protección CSRF", () => {
  const routes = registeredRoutes().filter((route) =>
    (route.path.startsWith("/admin/") || route.path.startsWith("/chofer/")) &&
    ["POST", "PATCH", "PUT", "DELETE"].includes(route.method)
  );
  assert.ok(routes.length > 0);
  for (const route of routes) {
    assert.match(route.middleware, /requireCsrf/, route.method + " " + route.path);
  }
});

test("el limitador cubre los intentos Basic Auth antes del desafío del staging", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "server-postgres.js"), "utf8");
  const limiter = source.indexOf("app.use(rateLimiter)");
  const basicAuth = source.indexOf('if (!stagingMode || req.path === "/health" ||');
  assert.ok(limiter >= 0 && basicAuth > limiter);
  assert.match(source, /failedStagingAuth/);
  assert.match(source, /stagingCredentialsConfigured/);
  assert.match(source, /Staging bloqueado: faltan credenciales Basic Auth/);
});


test("el staging permite la portada y el envío público limitado de solicitudes sin Basic Auth", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "server-postgres.js"), "utf8");
  assert.match(source, /function isPublicStagingPreviewRequest/);
  for (const publicPath of ["/", "/index.html", "/app.js", "/estilo.css", "/favicon.png", "/privacidad.html", "/resenas"]) {
    assert.ok(source.includes(`"${publicPath}"`), "ruta pública ausente: " + publicPath);
  }
  assert.match(source, /req\.path === "\/disponibilidad"/);
  assert.match(source, /req\.method === "POST" && req\.path === "\/reservas"/);
  assert.match(source, /app\.post\("\/reservas", reservationRateLimiter/);
  assert.match(source, /windowMs: 15 \* 60 \* 1000/);
  assert.match(source, /isPublicStagingPreviewRequest\(req\)/);
});
