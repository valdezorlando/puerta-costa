"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readConfig, REQUIRED_PAGES, SECURITY_HEADERS } = require("../staging-http-check");

function validEnvironment() {
  return {
    STAGING_BASE_URL: "https://puerta-costa-staging.onrender.com",
    STAGING_BASIC_USER: "stage-user",
    STAGING_BASIC_PASSWORD: "this-is-a-long-staging-password-2026"
  };
}

test("acepta un origen HTTPS válido y prepara Basic Auth", () => {
  const config = readConfig(validEnvironment());
  assert.equal(config.base.origin, "https://puerta-costa-staging.onrender.com");
  assert.match(config.authorization, /^Basic /);
});

test("rechaza una URL staging que no use HTTPS", () => {
  const env = validEnvironment();
  env.STAGING_BASE_URL = "http://puerta-costa-staging.onrender.com";
  assert.throws(() => readConfig(env), /origen HTTPS/);
});

test("rechaza rutas, credenciales, query o fragmentos en STAGING_BASE_URL", () => {
  for (const value of [
    "https://user:pass@puerta-costa-staging.onrender.com",
    "https://puerta-costa-staging.onrender.com/staging",
    "https://puerta-costa-staging.onrender.com/?token=x",
    "https://puerta-costa-staging.onrender.com/#fragment"
  ]) {
    const env = validEnvironment();
    env.STAGING_BASE_URL = value;
    assert.throws(() => readConfig(env), /origen HTTPS/);
  }
});

test("exige credenciales Basic Auth de staging suficientemente largas", () => {
  const env = validEnvironment();
  env.STAGING_BASIC_PASSWORD = "short";
  assert.throws(() => readConfig(env), /al menos 24 caracteres/);
});

test("la matriz remota contempla todas las páginas y cabeceras obligatorias", () => {
  assert.ok(REQUIRED_PAGES.includes("/"));
  assert.ok(REQUIRED_PAGES.includes("/admin.html"));
  assert.ok(REQUIRED_PAGES.includes("/chofer.html"));
  assert.equal(SECURITY_HEADERS["strict-transport-security"], "max-age=31536000; includeSubDomains");
  assert.equal(SECURITY_HEADERS["x-content-type-options"], "nosniff");
});
