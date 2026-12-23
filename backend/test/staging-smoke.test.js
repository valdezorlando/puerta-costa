"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateEnvironment } = require("../staging-smoke");
const { buildPoolOptions } = require("../db-config");

function validEnvironment() {
  return {
    APP_STAGE: "staging",
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://pc_staging_runtime:fake-password@localhost:5432/puerta_costa?sslmode=disable",
    STAGING_BASIC_USER: "stage-user",
    STAGING_BASIC_PASSWORD: "this-is-a-long-staging-password-2026",
    TRUST_PROXY: "true",
    PUBLIC_BASE_URL: "https://puerta-costa-staging.onrender.com",
    ALLOWED_ORIGINS: "https://puerta-costa-staging.onrender.com",
    DETOUR_CONSENT_THRESHOLD_MINUTES: "15"
  };
}

test("acepta la configuración mínima segura de staging y fuerza validación TLS", () => {
  const env = validEnvironment();
  assert.doesNotThrow(() => validateEnvironment(env));
  const options = buildPoolOptions(env);
  assert.deepEqual(options.ssl, { rejectUnauthorized: true });
  assert.doesNotMatch(options.connectionString, /sslmode=disable/i);
});

test("rechaza staging con Node fuera de producción", () => {
  const env = validEnvironment();
  env.NODE_ENV = "test";
  assert.throws(() => validateEnvironment(env), /NODE_ENV debe ser production/);
});

test("rechaza credenciales Basic Auth demasiado cortas", () => {
  const env = validEnvironment();
  env.STAGING_BASIC_PASSWORD = "short";
  assert.throws(() => validateEnvironment(env), /al menos 24 caracteres/);
});

test("rechaza orígenes adicionales o diferentes del origen público", () => {
  const env = validEnvironment();
  env.ALLOWED_ORIGINS += ",https://attacker.example";
  assert.throws(() => validateEnvironment(env), /únicamente el origen HTTPS exacto/);
});

test("rechaza URLs públicas con rutas, query o credenciales", () => {
  const env = validEnvironment();
  env.PUBLIC_BASE_URL = "https://example.com/staging";
  env.ALLOWED_ORIGINS = "https://example.com";
  assert.throws(() => validateEnvironment(env), /sin credenciales, ruta, query ni fragmento/);
});

test("mantiene Mercado Pago y los overrides TLS deshabilitados", () => {
  const env = validEnvironment();
  env.MP_ACCESS_TOKEN = "should-not-exist";
  assert.throws(() => validateEnvironment(env), /Mercado Pago debe permanecer deshabilitado/);

  const tlsEnv = validEnvironment();
  tlsEnv.PGSSL = "disable";
  assert.throws(() => validateEnvironment(tlsEnv), /PGSSL debe permanecer sin configurar/);

  const tlsOverride = validEnvironment();
  tlsOverride.PGSSL_REJECT_UNAUTHORIZED = "false";
  assert.throws(() => validateEnvironment(tlsOverride), /PGSSL_REJECT_UNAUTHORIZED=false/);
});

test("rechaza un umbral de desvío fuera de rango", () => {
  const env = validEnvironment();
  env.DETOUR_CONSENT_THRESHOLD_MINUTES = "0";
  assert.throws(() => validateEnvironment(env), /entero entre 1 y 240/);
});
