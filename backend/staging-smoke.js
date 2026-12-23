"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { buildPoolOptions } = require("./db-config");
const { createRoutingClient } = require("./routing");

const REQUIRED_TABLES = [
  "reservas",
  "viajes",
  "viaje_paradas",
  "ubicaciones",
  "usuarios",
  "sesiones",
  "asignaciones_chofer",
  "pagos",
  "pagos_eventos",
  "pagos_invitaciones",
  "comprobantes",
  "resenas",
  "resenas_eventos",
  "resena_invitaciones"
];

const TEST_ROUTE = [
  [-58.3816, -34.6037], // Plaza de Mayo, Buenos Aires
  [-58.3925, -34.6095]  // Congreso, Buenos Aires
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function validateEnvironment(env = process.env) {
  assert(env.APP_STAGE === "staging", "APP_STAGE debe ser staging");
  assert(env.NODE_ENV === "production", "NODE_ENV debe ser production para validar TLS y cookies seguras");
  assert(env.DATABASE_URL, "Falta DATABASE_URL");
  assert(!env.PGSSL, "PGSSL debe permanecer sin configurar en staging");
  assert(env.PGSSL_REJECT_UNAUTHORIZED !== "false",
    "PGSSL_REJECT_UNAUTHORIZED=false no está permitido en staging");
  assert(!env.MP_ACCESS_TOKEN, "Mercado Pago debe permanecer deshabilitado en staging");
  assert(env.STAGING_BASIC_USER, "Falta STAGING_BASIC_USER");
  assert(
    typeof env.STAGING_BASIC_PASSWORD === "string" && env.STAGING_BASIC_PASSWORD.length >= 24,
    "STAGING_BASIC_PASSWORD debe tener al menos 24 caracteres"
  );
  assert(env.TRUST_PROXY === "true", "TRUST_PROXY debe ser true en Render");
  assert(typeof env.PUBLIC_BASE_URL === "string" && env.PUBLIC_BASE_URL.startsWith("https://"),
    "PUBLIC_BASE_URL debe usar HTTPS");
  const publicUrl = new URL(env.PUBLIC_BASE_URL);
  assert(publicUrl.protocol === "https:" &&
    !publicUrl.username && !publicUrl.password &&
    (publicUrl.pathname === "/" || publicUrl.pathname === "") &&
    !publicUrl.search && !publicUrl.hash,
    "PUBLIC_BASE_URL debe ser el origen HTTPS sin credenciales, ruta, query ni fragmento");
  const publicOrigin = publicUrl.origin;
  const allowedOrigins = (env.ALLOWED_ORIGINS || "").split(",").map((value) => value.trim()).filter(Boolean);
  assert(allowedOrigins.length === 1 && allowedOrigins[0] === publicOrigin,
    "ALLOWED_ORIGINS debe contener únicamente el origen HTTPS exacto del staging");
  const threshold = Number(env.DETOUR_CONSENT_THRESHOLD_MINUTES);
  assert(Number.isInteger(threshold) && threshold >= 1 && threshold <= 240,
    "DETOUR_CONSENT_THRESHOLD_MINUTES debe ser un entero entre 1 y 240");

  const poolOptions = buildPoolOptions(env);
  assert(poolOptions.ssl && poolOptions.ssl.rejectUnauthorized === true,
    "La conexión PostgreSQL debe validar el certificado TLS");
}

async function main() {
  const { pool } = require("./db");
  const results = [];
  let client;
  try {
    validateEnvironment();
    results.push({ check: "environment", status: "PASS" });

    client = await pool.connect();
    const connection = await client.query(`
      SELECT current_database() AS database_name,
             current_user AS role_name,
             current_setting('server_version') AS server_version,
             (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) AS tls_enabled,
             has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create
    `);
    const details = connection.rows[0];
    assert(details.tls_enabled === true, "La conexión de la aplicación a PostgreSQL no está cifrada con TLS");
    assert(details.database_name === "puerta_costa", "DATABASE_URL no apunta a la base de staging esperada");
    assert(details.role_name === "pc_staging_runtime",
      "DATABASE_URL debe utilizar el rol restringido pc_staging_runtime");
    assert(details.schema_create === false,
      "El rol de la aplicación no debe poder crear objetos en el esquema public");
    results.push({
      check: "postgres-tls",
      status: "PASS",
      database: details.database_name,
      serverVersion: details.server_version,
      tls: true
    });

    const migrationDirectory = path.join(__dirname, "migrations");
    const expectedMigrations = fs.readdirSync(migrationDirectory)
      .filter((name) => /^\d+_.*\.sql$/.test(name))
      .map((name) => name.replace(/\.sql$/, ""))
      .sort();
    const appliedResult = await client.query(
      "SELECT version FROM schema_migrations ORDER BY version"
    );
    assert(expectedMigrations.length > 0, "No se encontraron archivos de migración en backend/migrations");
    const appliedMigrations = new Set(appliedResult.rows.map((row) => row.version));
    const expectedSet = new Set(expectedMigrations);
    const missingMigrations = expectedMigrations.filter((version) => !appliedMigrations.has(version));
    const unexpectedMigrations = [...appliedMigrations].filter((version) => !expectedSet.has(version));
    assert(missingMigrations.length === 0,
      "Faltan migraciones aplicadas: " + missingMigrations.join(", "));
    assert(unexpectedMigrations.length === 0,
      "Hay migraciones aplicadas que no existen en este código: " + unexpectedMigrations.join(", "));
    results.push({
      check: "migrations",
      status: "PASS",
      applied: appliedResult.rowCount,
      expected: expectedMigrations.length
    });

    const tableResult = await client.query(
      "SELECT name, to_regclass('public.' || name) IS NOT NULL AS present FROM unnest($1::text[]) AS t(name)",
      [REQUIRED_TABLES]
    );
    const missingTables = tableResult.rows.filter((row) => !row.present).map((row) => row.name);
    assert(missingTables.length === 0, "Faltan tablas: " + missingTables.join(", "));
    const permissions = await client.query(`
      SELECT
        (SELECT bool_and(has_table_privilege(current_user, 'public.' || name,
          'SELECT,INSERT,UPDATE,DELETE'))
         FROM unnest($1::text[]) AS t(name)) AS all_tables_rw,
        (SELECT bool_and(has_sequence_privilege(current_user, c.oid, 'USAGE'))
         FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname='public' AND c.relkind='S') AS all_sequences_rw
    `, [REQUIRED_TABLES]);
    assert(permissions.rows[0].all_tables_rw === true,
      "El rol de staging no tiene lectura/escritura completa en todas las tablas requeridas");
    assert(permissions.rows[0].all_sequences_rw === true,
      "El rol de staging no tiene permisos sobre todas las secuencias necesarias");
    results.push({
      check: "schema-and-least-privilege",
      status: "PASS",
      requiredTables: REQUIRED_TABLES.length,
      runtimeRole: details.role_name,
      canCreateSchemaObjects: false
    });

    client.release();
    client = null;

    if (process.env.ORS_API_KEY) {
      const routing = createRoutingClient();
      const route = await routing.route(TEST_ROUTE);
      assert(Number.isFinite(route.durationSeconds) && route.durationSeconds > 0,
        "ORS devolvió una duración inválida");
      assert(Number.isFinite(route.distanceMeters) && route.distanceMeters > 0,
        "ORS devolvió una distancia inválida");
      results.push({
        check: "openrouteservice",
        status: "PASS",
        test: "public-landmark-route",
        durationSeconds: Math.round(route.durationSeconds),
        distanceMeters: Math.round(route.distanceMeters)
      });
    } else {
      const required = process.env.STAGING_REQUIRE_ORS === "true";
      results.push({ check: "openrouteservice", status: required ? "FAIL" : "SKIP", reason: "ORS_API_KEY no configurada" });
      assert(!required, "STAGING_REQUIRE_ORS=true pero falta ORS_API_KEY");
    }

    console.log(JSON.stringify({ stagingSmoke: "PASS", checks: results }));
  } catch (error) {
    results.push({ check: "staging-smoke", status: "FAIL", error: error.message });
    console.error(JSON.stringify({ stagingSmoke: "FAIL", checks: results }));
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main();
}

module.exports = { validateEnvironment, REQUIRED_TABLES, TEST_ROUTE };
