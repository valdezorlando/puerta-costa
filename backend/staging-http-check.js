"use strict";

const REQUIRED_PAGES = [
  "/",
  "/admin.html",
  "/bootstrap.html",
  "/chofer.html",
  "/opinar.html",
  "/pagar.html",
  "/privacidad.html",
  "/recorrido.html"
];

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "geolocation=(self)",
  "strict-transport-security": "max-age=31536000; includeSubDomains"
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readConfig(env = process.env) {
  assert(typeof env.STAGING_BASE_URL === "string" && env.STAGING_BASE_URL,
    "Falta STAGING_BASE_URL");
  const base = new URL(env.STAGING_BASE_URL);
  assert(base.protocol === "https:" && !base.username && !base.password &&
    (base.pathname === "/" || base.pathname === "") && !base.search && !base.hash,
    "STAGING_BASE_URL debe ser un origen HTTPS sin credenciales, ruta, query ni fragmento");
  assert(env.STAGING_BASIC_USER, "Falta STAGING_BASIC_USER");
  assert(typeof env.STAGING_BASIC_PASSWORD === "string" && env.STAGING_BASIC_PASSWORD.length >= 24,
    "STAGING_BASIC_PASSWORD debe tener al menos 24 caracteres");
  return {
    base,
    authorization: "Basic " + Buffer.from(
      env.STAGING_BASIC_USER + ":" + env.STAGING_BASIC_PASSWORD
    ).toString("base64")
  };
}

async function main(env = process.env, fetchImpl = globalThis.fetch) {
  const { base, authorization } = readConfig(env);
  assert(typeof fetchImpl === "function", "Node necesita fetch disponible");
  const results = [];

  async function request(path, options = {}) {
    const url = new URL(path, base);
    assert(url.origin === base.origin, "La prueba intentó salir del origen de staging");
    const headers = {
      ...(options.auth === false ? {} : { Authorization: authorization }),
      ...(options.origin === false ? {} : { Origin: base.origin }),
      ...(options.headers || {})
    };
    const response = await fetchImpl(url, {
      method: options.method || "GET",
      headers,
      body: options.body,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000)
    });
    assert(response.status < 300 || response.status === 401 || response.status === 404 || response.status === 503,
      path + " devolvió una redirección o error inesperado: HTTP " + response.status);
    return response;
  }

  const healthResponse = await request("/health", { auth: false, origin: false });
  assert(healthResponse.status === 200, "/health debe responder 200 sin Basic Auth");
  const health = await healthResponse.json();
  assert(health && health.ok === true && health.storage === "postgresql",
    "/health no confirmó PostgreSQL");
  for (const [header, expected] of Object.entries(SECURITY_HEADERS)) {
    assert(healthResponse.headers.get(header) === expected,
      "Cabecera incorrecta o ausente: " + header);
  }
  assert(healthResponse.headers.get("content-security-policy-report-only"),
    "Falta Content-Security-Policy-Report-Only");
  assert(!healthResponse.headers.get("content-security-policy"),
    "CSP no debe pasar a modo enforce sin la revisión visual en navegador");
  assert(!healthResponse.headers.get("x-powered-by"), "Express no debe revelar X-Powered-By");
  results.push({ check: "health-and-security-headers", status: "PASS" });

  const preview = await request("/", { auth: false });
  assert(preview.status === 200, "La portada pública de demostración debe responder 200 sin Basic Auth");
  assert((preview.headers.get("content-type") || "").includes("text/html"),
    "La portada pública debe devolver HTML");
  results.push({ check: "public-read-only-preview", status: "PASS" });

  const locked = await request("/admin.html", { auth: false });
  assert(locked.status === 401, "Una página protegida debe rechazar Basic Auth ausente");
  assert(/^Basic\s+/i.test(locked.headers.get("www-authenticate") || ""),
    "La respuesta 401 no incluyó el desafío Basic Auth");
  assert(locked.headers.get("cache-control") === "no-store",
    "La respuesta de Basic Auth debe usar no-store");
  results.push({ check: "basic-auth-gate", status: "PASS" });

  const discoveredPaths = new Set();
  for (const pagePath of REQUIRED_PAGES) {
    const response = await request(pagePath);
    assert(response.status === 200, pagePath + " devolvió HTTP " + response.status);
    assert((response.headers.get("content-type") || "").includes("text/html"),
      pagePath + " no devolvió HTML");
    const html = await response.text();
    const pattern = /(?:src|href)=["']([^"']+)["']/gi;
    let match;
    while ((match = pattern.exec(html)) !== null) {
      const raw = match[1].trim();
      if (!raw || raw.startsWith("#") || /^(?:mailto:|tel:|javascript:|data:|blob:)/i.test(raw)) continue;
      let asset;
      try { asset = new URL(raw, new URL(pagePath, base)); } catch (_) { continue; }
      if (asset.origin === base.origin) discoveredPaths.add(asset.pathname + asset.search);
    }
    results.push({ check: "page", path: pagePath, status: "PASS" });
  }

  const assetPaths = [...discoveredPaths];
  for (const assetPath of assetPaths) {
    const response = await request(assetPath);
    assert(response.status === 200, "Recurso interno roto: " + assetPath + " (HTTP " + response.status + ")");
  }
  results.push({ check: "internal-navigation-and-assets", status: "PASS", checked: assetPaths.length });

  for (const path of ["/admin/reservas", "/chofer/me"]) {
    const response = await request(path);
    assert(response.status === 401, path + " debe exigir sesión de aplicación además de Basic Auth");
  }
  results.push({ check: "admin-and-driver-session-gates", status: "PASS" });

  for (const path of ["/AUDITORIA-SEGURIDAD.md", "/backend/db.js", "/backend/migrations/001_initial_schema.sql"]) {
    const response = await request(path);
    assert(response.status === 404, "Archivo interno expuesto: " + path);
  }
  results.push({ check: "private-files-not-published", status: "PASS" });

  const paymentResponse = await request("/crear-pago", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  });
  assert(paymentResponse.status === 503, "Mercado Pago debe permanecer deshabilitado en staging");
  results.push({ check: "online-payments-disabled", status: "PASS" });

  console.log(JSON.stringify({
    stagingHttpCheck: "PASS",
    origin: base.origin,
    pagesChecked: REQUIRED_PAGES.length,
    internalPathsChecked: assetPaths.length,
    checks: results
  }));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(JSON.stringify({ stagingHttpCheck: "FAIL", error: error.message }));
    process.exitCode = 1;
  });
}

module.exports = { readConfig, REQUIRED_PAGES, SECURITY_HEADERS };
