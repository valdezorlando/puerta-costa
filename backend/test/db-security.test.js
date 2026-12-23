"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildPoolOptions } = require("../db-config");

test("production PostgreSQL TLS cannot be downgraded by URL query parameters or environment flags", () => {
  const options = buildPoolOptions({
    DATABASE_URL: "postgresql://pc_user:opaque-password@db.example.test:5432/puerta_costa?sslmode=no-verify&ssl=0&sslrootcert=%2Ftmp%2Fca.pem&application_name=puerta-costa",
    NODE_ENV: "production",
    PGSSL: "disable",
    PGSSL_REJECT_UNAUTHORIZED: "false",
    PG_POOL_MAX: "12"
  });

  assert.deepEqual(options.ssl, { rejectUnauthorized: true });
  assert.equal(options.max, 12);

  const sanitizedUrl = new URL(options.connectionString);
  for (const name of ["ssl", "sslmode", "sslcert", "sslkey", "sslrootcert", "sslnegotiation", "uselibpqcompat"]) {
    assert.equal(sanitizedUrl.searchParams.has(name), false, name);
  }
  assert.equal(sanitizedUrl.searchParams.get("application_name"), "puerta-costa");
});

test("TLS certificate validation is strict outside the isolated test environment", () => {
  const options = buildPoolOptions({
    DATABASE_URL: "postgres://user:pass@db.example.test/database",
    NODE_ENV: "staging",
    PGSSL: "disable",
    PGSSL_REJECT_UNAUTHORIZED: "false"
  });

  assert.deepEqual(options.ssl, { rejectUnauthorized: true });
});

test("TLS can be disabled only for the explicit ephemeral test environment", () => {
  const options = buildPoolOptions({
    DATABASE_URL: "postgres://user:pass@localhost/test",
    NODE_ENV: "test",
    PGSSL: "disable"
  });

  assert.equal(options.ssl, false);
});

test("custom PostgreSQL CA can be supplied without disabling certificate validation", () => {
  const ca = "-----BEGIN CERTIFICATE-----\nTEST-CA\n-----END CERTIFICATE-----";
  const options = buildPoolOptions({
    DATABASE_URL: "postgres://user:pass@db.example.test/database?sslmode=require",
    NODE_ENV: "production",
    PGSSL_CA: ca
  });

  assert.equal(options.ssl.rejectUnauthorized, true);
  assert.equal(options.ssl.ca, ca);
});

test("invalid or missing DATABASE_URL is rejected", () => {
  assert.throws(() => buildPoolOptions({}), /Falta configurar DATABASE_URL/);
  assert.throws(() => buildPoolOptions({ DATABASE_URL: "https://example.test/db" }), /protocolo postgres/);
});
